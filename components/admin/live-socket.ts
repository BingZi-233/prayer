"use client"

import {
  LIVE_PATH,
  parseLiveMessage,
  type LiveMessage,
  type LiveTopic,
} from "@/lib/core/live/topics"

/**
 * 每个标签页一条共享的 /api/live 连接(模块单例,按订阅引用计数)。
 * status/logs 推数据,其余主题推失效;订阅方自己消化。
 * 每次(重)连成功都通知全部订阅方:断线期间错过的变更靠这次补齐
 * (客户端一律 HTTP 重取;有 provider 的主题服务端同时可能推快照,
 * 先后竞争由代际丢弃过期 HTTP)。
 */
export type LiveSocketEvent = { type: "reconnect" } | LiveMessage

type Listener = (event: LiveSocketEvent) => void

interface Subscription {
  topics: ReadonlySet<LiveTopic>
  listener: Listener
}

const RECONNECT_MIN_MS = 1_000
const RECONNECT_MAX_MS = 30_000
/** 最后一个订阅方离开后延迟关闭,页面切换时不反复断连 */
const IDLE_CLOSE_MS = 5_000

const subscriptions = new Set<Subscription>()
const connectionListeners = new Set<() => void>()
let socket: WebSocket | null = null
let connected = false
let retryMs = RECONNECT_MIN_MS
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null

function setConnected(value: boolean): void {
  if (connected === value) return
  connected = value
  for (const listener of [...connectionListeners]) listener()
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
  if (reconnectTimer || subscriptions.size === 0) return
  const delay = retryMs
  retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function connect(): void {
  if (socket || subscriptions.size === 0) return
  // 非浏览器环境(单测/SSR)没有 WebSocket:只登记订阅,不建连
  if (typeof WebSocket === "undefined" || typeof location === "undefined")
    return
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
    setConnected(true)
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
    setConnected(false)
    scheduleReconnect()
  }
  // error 之后必有 close,重连统一在 onclose 里排。
  ws.onerror = () => {}
}

function disconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  retryMs = RECONNECT_MIN_MS
  const ws = socket
  socket = null
  ws?.close()
  setConnected(false)
}

/** 订阅主题;返回取消函数。连接(重)建立时也会回调一次 reconnect。 */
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

/** useSyncExternalStore 用:实时连接是否在线 */
export function subscribeLiveConnection(listener: () => void): () => void {
  connectionListeners.add(listener)
  return () => {
    connectionListeners.delete(listener)
  }
}

export function isLiveConnected(): boolean {
  return connected
}
