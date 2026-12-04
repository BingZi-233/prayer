import WebSocket from "ws"
import { emitErrorSafely } from "../../core/bus"
import { logger } from "../../core/logger"
import { errorMessage, redactSensitive } from "../../core/log-context"
import { StaleWatchdog } from "../keepalive"

const OP_DISPATCH = 0
const OP_HEARTBEAT = 1
const OP_IDENTIFY = 2
const OP_RESUME = 6
const OP_RECONNECT = 7
const OP_INVALID_SESSION = 9
const OP_HELLO = 10
const OP_HEARTBEAT_ACK = 11

const DEFAULT_BACKOFF_MS = 1000
const DEFAULT_MAX_BACKOFF_MS = 30_000
const DEFAULT_HEARTBEAT_FACTOR = 3
const DEFAULT_MIN_LIVENESS_MS = 15_000
const LRU_MAX = 256

/** 官方错误码表:session 失效,须丢弃 session 改走 Identify */
function closeNeedsIdentify(code: number): boolean {
  return code === 4006 || code === 4007 || (code >= 4900 && code <= 4913)
}

/** 官方错误码表:参数/权限/下架/封禁类,重连无意义 */
function closeIsFatal(code: number): boolean {
  return (
    code === 4001 ||
    code === 4002 ||
    (code >= 4010 && code <= 4014) ||
    code === 4914 ||
    code === 4915
  )
}

export interface QqBotDispatch {
  t: string
  d: unknown
  s: number | null
}

export interface QqBotStats {
  lastRxAt?: number
  reconnects: number
  staleReconnects: number
  connectionErrors: number
  lastError?: string
  sessionId?: string
  /** 当前会话是否由 Resume 恢复 */
  resumed?: boolean
}

export interface QqBotSocket {
  readyState: number
  on(event: string, listener: (...args: unknown[]) => void): unknown
  send(data: string): unknown
  close(code?: number, reason?: string): void
  terminate?: () => void
}

export type QqBotWebSocketCtor = new (url: string) => QqBotSocket

export interface QqBotGatewayOpts {
  getToken: () => Promise<string>
  getGatewayUrl: () => Promise<string>
  WebSocketCtor?: QqBotWebSocketCtor
  onDispatch?: (event: QqBotDispatch) => void
  onStatus?: (connected: boolean) => void
  heartbeatFactor?: number
  minLivenessMs?: number
  maxBackoffMs?: number
  initialBackoffMs?: number
}

class RecentIdSet {
  private readonly ids = new Set<string>()
  private readonly order: string[] = []

  constructor(private readonly max = LRU_MAX) {}

  seen(id: string): boolean {
    if (this.ids.has(id)) return true
    this.ids.add(id)
    this.order.push(id)
    if (this.order.length > this.max) {
      const old = this.order.shift()
      if (old !== undefined) this.ids.delete(old)
    }
    return false
  }
}

function rawToString(raw: unknown): string {
  if (typeof raw === "string") return raw
  if (Buffer.isBuffer(raw)) return raw.toString()
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString()
  if (Array.isArray(raw)) return Buffer.concat(raw as Buffer[]).toString()
  return String(raw)
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null
  return v as Record<string, unknown>
}

function seqOf(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null
}

/**
 * QQ 官方机器人 WebSocket 网关状态机：Hello / Identify / Resume / 心跳 / 重连。
 */
export class QqBotGateway {
  private ws?: QqBotSocket
  private stopped = false
  private connected = false
  private backoff: number
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private heartbeatTimer?: ReturnType<typeof setInterval>
  private watchdog?: StaleWatchdog
  private lastRxAt?: number
  private lastSeq: number | null = null
  private sessionId?: string
  private resumed = false
  private reconnects = 0
  private staleReconnects = 0
  private connectionErrors = 0
  private lastError?: string
  private generation = 0
  private readonly recentIds = new RecentIdSet()
  private readonly reportedSockets = new WeakSet<object>()
  private readonly WebSocketCtor: QqBotWebSocketCtor
  private readonly heartbeatFactor: number
  private readonly minLivenessMs: number
  private readonly maxBackoffMs: number
  private readonly initialBackoffMs: number

  constructor(private readonly opts: QqBotGatewayOpts) {
    this.WebSocketCtor = opts.WebSocketCtor ?? WebSocket
    this.heartbeatFactor = opts.heartbeatFactor ?? DEFAULT_HEARTBEAT_FACTOR
    this.minLivenessMs = opts.minLivenessMs ?? DEFAULT_MIN_LIVENESS_MS
    this.maxBackoffMs = opts.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
    this.initialBackoffMs = opts.initialBackoffMs ?? DEFAULT_BACKOFF_MS
    this.backoff = this.initialBackoffMs
  }

  isConnected(): boolean {
    return this.connected
  }

  stats(): QqBotStats {
    return {
      lastRxAt: this.lastRxAt,
      reconnects: this.reconnects,
      staleReconnects: this.staleReconnects,
      connectionErrors: this.connectionErrors,
      lastError: this.lastError,
      sessionId: this.sessionId,
      resumed: this.resumed,
    }
  }

  async start(): Promise<void> {
    this.stopped = false
    this.lastError = undefined
    this.backoff = this.initialBackoffMs
    if (!this.ws) void this.connect()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.generation++
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
    this.stopKeepalive()
    this.setConnected(false)
    this.closeSocket()
  }

  private setConnected(v: boolean): void {
    if (this.connected === v) return
    this.connected = v
    this.opts.onStatus?.(v)
  }

  private async connect(): Promise<void> {
    if (this.stopped) return
    const gen = ++this.generation
    try {
      const url = await this.opts.getGatewayUrl()
      if (this.stopped || gen !== this.generation) return
      const ws = new this.WebSocketCtor(url)
      this.ws = ws
      this.bind(ws, gen)
    } catch (err) {
      if (this.stopped || gen !== this.generation) return
      this.reportError("qqbot.gateway.connect", err)
      this.scheduleReconnect()
    }
  }

  private bind(ws: QqBotSocket, gen: number): void {
    ws.on("open", () => {
      if (this.stopped || this.ws !== ws || gen !== this.generation) return
      this.lastError = undefined
    })

    ws.on("message", (raw: unknown) => {
      if (this.stopped || this.ws !== ws || gen !== this.generation) return
      this.lastRxAt = Date.now()
      this.watchdog?.touch()
      let frame: Record<string, unknown>
      try {
        frame = JSON.parse(rawToString(raw)) as Record<string, unknown>
      } catch {
        return
      }
      this.handleFrame(ws, frame)
    })

    ws.on("close", (code: unknown, reason: unknown) => {
      if (this.ws !== ws || gen !== this.generation) return
      this.stopKeepalive()
      this.setConnected(false)
      const closeCode = typeof code === "number" ? code : 0
      if (!this.stopped && closeCode !== 1000) {
        const reasonText =
          reason == null
            ? ""
            : Buffer.isBuffer(reason)
              ? reason.toString().slice(0, 200)
              : String(reason).slice(0, 200)
        this.reportError(
          "qqbot.ws.close",
          new Error(
            `WebSocket abnormal close code=${closeCode}${reasonText ? ` reason=${reasonText}` : ""}`
          ),
          ws
        )
      }
      this.ws = undefined
      if (closeIsFatal(closeCode)) {
        // 致命码:不重连,保留 lastError 供后台展示;改配置后重启通道恢复
        this.lastError = `网关拒绝连接 code=${closeCode},已停止重连`
        logger.log("error", `[qqbot] ${this.lastError}`)
        return
      }
      if (closeNeedsIdentify(closeCode)) {
        this.sessionId = undefined
        this.lastSeq = null
        this.resumed = false
      }
      this.scheduleReconnect()
    })

    ws.on("error", (err: unknown) => {
      this.reportError(
        "qqbot.ws.error",
        err instanceof Error ? err : new Error(errorMessage(err)),
        ws
      )
      try {
        ws.close()
      } catch {
        /* already closed */
      }
    })
  }

  private handleFrame(ws: QqBotSocket, frame: Record<string, unknown>): void {
    const op = Number(frame.op)
    if (op === OP_HELLO) {
      const d = asRecord(frame.d)
      const interval = Number(d?.heartbeat_interval)
      if (Number.isFinite(interval) && interval > 0) {
        this.startKeepalive(ws, interval)
      }
      void this.identifyOrResume(ws)
      return
    }
    if (op === OP_HEARTBEAT_ACK) return
    if (op === OP_RECONNECT) {
      this.forceReconnect(ws, true)
      return
    }
    if (op === OP_INVALID_SESSION) {
      this.sessionId = undefined
      this.lastSeq = null
      this.resumed = false
      void this.sendIdentify(ws)
      return
    }
    if (op === OP_DISPATCH) {
      const s = seqOf(frame.s)
      if (s != null) this.lastSeq = s
      const t = typeof frame.t === "string" ? frame.t : ""
      if (t === "READY") {
        const d = asRecord(frame.d)
        const sid = typeof d?.session_id === "string" ? d.session_id : ""
        if (sid) this.sessionId = sid
        logger.info("[qqbot] 网关 READY", { scope: "qqbot.gateway" })
        this.resumed = false
        this.backoff = this.initialBackoffMs
        this.setConnected(true)
        this.lastError = undefined
        // 鉴权成功立即补一跳,避免首跳拖满一个周期触发 4009
        this.sendHeartbeat(ws)
        return
      }
      if (t === "RESUMED") {
        this.resumed = true
        this.backoff = this.initialBackoffMs
        this.setConnected(true)
        this.lastError = undefined
        this.sendHeartbeat(ws)
        return
      }
      if (!t) return
      const d = frame.d
      const rec = asRecord(d)
      const msgId = typeof rec?.id === "string" ? rec.id : ""
      if (msgId && this.recentIds.seen(msgId)) return
      this.opts.onDispatch?.({ t, d, s: s ?? this.lastSeq })
    }
  }

  private async identifyOrResume(ws: QqBotSocket): Promise<void> {
    if (this.stopped || this.ws !== ws) return
    if (this.sessionId && this.lastSeq != null) {
      await this.sendResume(ws)
      return
    }
    await this.sendIdentify(ws)
  }

  private async sendIdentify(ws: QqBotSocket): Promise<void> {
    if (this.stopped || this.ws !== ws) return
    try {
      const token = await this.opts.getToken()
      if (this.stopped || this.ws !== ws) return
      this.sendJson(ws, {
        op: OP_IDENTIFY,
        d: {
          token: `QQBot ${token}`,
          intents: 1 << 25,
          shard: [0, 1],
          properties: {},
        },
      })
    } catch (err) {
      this.reportError("qqbot.identify", err)
      this.forceReconnect(ws, false)
    }
  }

  private async sendResume(ws: QqBotSocket): Promise<void> {
    if (this.stopped || this.ws !== ws || !this.sessionId) return
    try {
      const token = await this.opts.getToken()
      if (this.stopped || this.ws !== ws) return
      this.sendJson(ws, {
        op: OP_RESUME,
        d: {
          token: `QQBot ${token}`,
          session_id: this.sessionId,
          seq: this.lastSeq,
        },
      })
    } catch (err) {
      this.reportError("qqbot.resume", err)
      this.forceReconnect(ws, false)
    }
  }

  private sendHeartbeat(ws: QqBotSocket): void {
    if (this.stopped || this.ws !== ws || ws.readyState !== 1) return
    this.sendJson(ws, { op: OP_HEARTBEAT, d: this.lastSeq })
  }

  private sendJson(ws: QqBotSocket, payload: unknown): void {
    if (ws.readyState !== 1) return
    try {
      ws.send(JSON.stringify(payload))
    } catch (err) {
      this.reportError("qqbot.ws.send", err, ws)
    }
  }

  private startKeepalive(ws: QqBotSocket, intervalMs: number): void {
    this.stopKeepalive()
    const liveness = Math.max(
      intervalMs * this.heartbeatFactor,
      this.minLivenessMs
    )
    this.watchdog = new StaleWatchdog({
      onStale: () => {
        this.staleReconnects++
        this.reportError(
          "qqbot.stale",
          new Error(
            `${liveness}ms 无入站帧,判定链路僵死,强制重连(累计 ${this.staleReconnects} 次)`
          ),
          ws
        )
        this.forceReconnect(ws, true)
      },
    })
    this.watchdog.start(liveness)
    this.heartbeatTimer = setInterval(() => this.sendHeartbeat(ws), intervalMs)
  }

  private stopKeepalive(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = undefined
    }
    this.watchdog?.stop()
    this.watchdog = undefined
  }

  private forceReconnect(ws: QqBotSocket, keepSession: boolean): void {
    if (!keepSession) {
      this.sessionId = undefined
      this.lastSeq = null
      this.resumed = false
    }
    try {
      if (typeof ws.terminate === "function") ws.terminate()
      else ws.close()
    } catch {
      /* ignore */
    }
  }

  private closeSocket(): void {
    const ws = this.ws
    this.ws = undefined
    if (!ws) return
    try {
      ws.close(1000)
    } catch {
      /* ignore */
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return
    if (this.reconnectTimer) return
    this.reconnects++
    const delay = this.backoff
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      void this.connect()
    }, delay)
    this.backoff = Math.min(this.backoff * 2, this.maxBackoffMs)
  }

  private reportError(scope: string, err: unknown, ws?: QqBotSocket): void {
    if (this.stopped) return
    if (ws && this.reportedSockets.has(ws)) return
    if (ws) this.reportedSockets.add(ws)
    const message = redactSensitive(errorMessage(err)).slice(0, 300)
    this.lastError = message
    this.connectionErrors++
    logger.log("error", `[qqbot] ${scope}: ${message}`)
    emitErrorSafely({
      scope,
      err,
      channel: "qqbot",
      userVisible: false,
    })
  }
}
