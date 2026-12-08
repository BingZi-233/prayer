"use client"

import { onApiUnauthorized } from "@/lib/core/http-client"
import {
  LIVE_PATH,
  parseLiveMessage,
  type LiveMessage,
  type LiveTopic,
} from "@/lib/core/live/topics"

/**
 * 每个标签页一条共享的 /api/live 连接(模块单例,按订阅引用计数)与显式连接状态机:
 * idle -> connecting -> connected <-> reconnecting -> degraded(断线>10s启动30s慢轮询兜底) | unauthorized(401停连)
 */
export type LiveConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "degraded"
  | "unauthorized"

export type LiveSocketEvent = { type: "reconnect" } | LiveMessage

type Listener = (event: LiveSocketEvent) => void

interface Subscription {
  topics: ReadonlySet<LiveTopic>
  listener: Listener
}

const RECONNECT_MIN_MS = 1_000
const RECONNECT_MAX_MS = 30_000
const DEGRADED_AFTER_MS = 10_000
const DEGRADED_POLL_MS = 30_000
/** 最后一个订阅方离开后延迟关闭,页面切换时不反复断连 */
const IDLE_CLOSE_MS = 5_000

const subscriptions = new Set<Subscription>()
const connectionListeners = new Set<() => void>()
let socket: WebSocket | null = null
let connectionState: LiveConnectionState = "idle"
let retryMs = RECONNECT_MIN_MS
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let degradedTimer: ReturnType<typeof setTimeout> | null = null
let fallbackPollTimer: ReturnType<typeof setInterval> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let unauthorizedBound = false

function setConnectionState(next: LiveConnectionState): void {
  if (connectionState === next) return
  connectionState = next
  if (next === "connected" || next === "idle" || next === "unauthorized") {
    clearDegradedTimers()
  }
  for (const listener of [...connectionListeners]) listener()
}

function clearDegradedTimers(): void {
  if (degradedTimer) {
    clearTimeout(degradedTimer)
    degradedTimer = null
  }
  if (fallbackPollTimer) {
    clearInterval(fallbackPollTimer)
    fallbackPollTimer = null
  }
}

function armDegradedFallback(): void {
  if (degradedTimer || fallbackPollTimer || connectionState === "unauthorized")
    return
  degradedTimer = setTimeout(() => {
    degradedTimer = null
    if (
      connectionState === "connected" ||
      connectionState === "unauthorized" ||
      subscriptions.size === 0
    ) {
      return
    }
    setConnectionState("degraded")
    // WS 被反代拦截或长时断线时，单标签页统一每 30s 触发一次 HTTP 降级刷新
    fallbackPollTimer = setInterval(() => {
      if (connectionState === "degraded" && subscriptions.size > 0) {
        dispatch({ type: "reconnect" })
      }
    }, DEGRADED_POLL_MS)
  }, DEGRADED_AFTER_MS)
}

function bindUnauthorizedOnce(): void {
  if (unauthorizedBound) return
  unauthorizedBound = true
  onApiUnauthorized(() => {
    // 登录凭据失效时停止无意义的 WS 重连风暴，等待重新登录
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    const ws = socket
    socket = null
    ws?.close()
    setConnectionState("unauthorized")
  })
}

function matches(sub: Subscription, event: LiveSocketEvent): boolean {
  if (event.type === "reconnect") return true
  if (event.type === "invalidate") {
    return event.topics.some((topic) => sub.topics.has(topic))
  }
  return sub.topics.has(event.topic)
}

function dispatch(event: LiveSocketEvent): void {
  for (const sub of [...subscriptions]) {
    if (!matches(sub, event)) continue
    try {
      sub.listener(event)
    } catch {
      // 单个订阅方出错不影响其它订阅方。
    }
  }
}

function scheduleReconnect(): void {
  if (
    reconnectTimer ||
    subscriptions.size === 0 ||
    connectionState === "unauthorized"
  ) {
    return
  }
  if (connectionState !== "degraded") {
    setConnectionState("reconnecting")
  }
  armDegradedFallback()
  const delay = retryMs
  retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function connect(): void {
  bindUnauthorizedOnce()
  if (socket || subscriptions.size === 0 || connectionState === "unauthorized")
    return
  // 非浏览器环境(单测/SSR)没有 WebSocket:只登记订阅,不建连
  if (typeof WebSocket === "undefined" || typeof location === "undefined")
    return
  if (connectionState === "idle") {
    setConnectionState("connecting")
    armDegradedFallback()
  }
  const scheme = location.protocol === "https:" ? "wss" : "ws"
  let ws: WebSocket
  try {
    ws = new WebSocket(`${scheme}://${location.host}${LIVE_PATH}`)
  } catch {
    scheduleReconnect()
    return
  }
  socket = ws
  ws.onopen = () => {
    retryMs = RECONNECT_MIN_MS
    setConnectionState("connected")
    dispatch({ type: "reconnect" })
  }
  ws.onmessage = (event) => {
    const message = parseLiveMessage(event.data)
    if (!message) return
    if (message.type === "invalidate" && message.topics.length === 0) return
    dispatch(message)
  }
  ws.onclose = () => {
    if (socket !== ws) return
    socket = null
    if (connectionState !== "unauthorized") {
      scheduleReconnect()
    }
  }
  ws.onerror = () => {}
}

function disconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  clearDegradedTimers()
  retryMs = RECONNECT_MIN_MS
  const ws = socket
  socket = null
  ws?.close()
  setConnectionState("idle")
}

/** 重新登录成功后重置未授权锁并立即恢复连接。 */
export function resetLiveAuth(): void {
  if (connectionState === "unauthorized") {
    connectionState = "idle"
  }
  if (subscriptions.size > 0) connect()
}

/** 订阅主题;返回取消函数。连接(重)建立或降级轮询周期到达时回调 reconnect。 */
export function subscribeLive(
  topics: readonly LiveTopic[],
  listener: Listener
): () => void {
  const sub: Subscription = { topics: new Set(topics), listener }
  subscriptions.add(sub)
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (connectionState === "unauthorized") {
    // 新进入后台页挂载时允许重新探测一次(例如刚从 /login 跳转回来)
    connectionState = "idle"
  }
  connect()
  return () => {
    if (!subscriptions.delete(sub) || subscriptions.size > 0) return
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (subscriptions.size === 0) disconnect()
    }, IDLE_CLOSE_MS)
  }
}

/** useSyncExternalStore 用:订阅实时连接状态变化 */
export function subscribeLiveConnection(listener: () => void): () => void {
  connectionListeners.add(listener)
  return () => {
    connectionListeners.delete(listener)
  }
}

export function getLiveConnectionState(): LiveConnectionState {
  return connectionState
}

export function isLiveConnected(): boolean {
  return connectionState === "connected"
}
