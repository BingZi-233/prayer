import {
  LIVE_TOPICS,
  type LiveInvalidateMessage,
  type LiveTopic,
} from "./topics.ts"

/**
 * 实时刷新中枢:收集各写入点的主题失效,~300ms 合并后广播给已连接的后台页面。
 *
 * globalThis 单例(同 bus/logger):server.ts 由 Node 原生加载本文件,
 * Next 打包后的服务端代码另有一份模块实例,两边经 globalThis 拿到同一个 hub。
 * 只用可擦除 TS 语法(无参数属性/enum),import 带 .ts 扩展名,保证 `node server.ts` 可直接加载。
 */
export interface LiveClient {
  send(data: string): void
}

export interface LiveHubTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

export const LIVE_FLUSH_MS = 300
/**
 * 两次广播的最小间隔。消息流事件(每条群消息都会触发好几个)在群活跃时
 * 300ms 合并压不住,后台页面会每隔一两秒重取一批接口;这里节流到最多每 5s 一次。
 * 安静期后的首个变更仍只等 LIVE_FLUSH_MS。
 */
export const LIVE_MIN_INTERVAL_MS = 5_000
/** 时间派生字段(rx=Ns ago、会话 active、lag)与零散无事件写入的兜底刷新周期 */
export const LIVE_FALLBACK_MS = 60_000
export const LIVE_FALLBACK_TOPICS: LiveTopic[] = [
  "status",
  "sessions",
  "groups",
  "reflection",
]

const defaultTimers: LiveHubTimers = {
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms)
    t.unref?.()
    return t
  },
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => {
    const t = setInterval(fn, ms)
    t.unref?.()
    return t
  },
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
}

export class LiveHub {
  private readonly clients = new Set<LiveClient>()
  private readonly pending = new Set<LiveTopic>()
  private flushHandle: unknown = null
  private fallbackHandle: unknown = null
  private readonly timers: LiveHubTimers
  private readonly flushMs: number
  private readonly minIntervalMs: number
  private readonly fallbackMs: number
  private readonly now: () => number
  private lastFlushAt = Number.NEGATIVE_INFINITY

  constructor(
    options: {
      timers?: LiveHubTimers
      flushMs?: number
      minIntervalMs?: number
      fallbackMs?: number
      now?: () => number
    } = {}
  ) {
    this.timers = options.timers ?? defaultTimers
    this.flushMs = options.flushMs ?? LIVE_FLUSH_MS
    this.minIntervalMs = options.minIntervalMs ?? LIVE_MIN_INTERVAL_MS
    this.fallbackMs = options.fallbackMs ?? LIVE_FALLBACK_MS
    this.now = options.now ?? Date.now
  }

  get clientCount(): number {
    return this.clients.size
  }

  /** 标记主题失效;无连接时直接丢弃(重连会全量补拉)。合并 + 节流后广播。 */
  notify(...topics: LiveTopic[]): void {
    if (this.clients.size === 0 || topics.length === 0) return
    for (const topic of topics) this.pending.add(topic)
    if (this.flushHandle !== null) return
    const delay = Math.max(
      this.flushMs,
      this.lastFlushAt + this.minIntervalMs - this.now()
    )
    this.flushHandle = this.timers.setTimeout(() => {
      this.flushHandle = null
      this.flush()
    }, delay)
  }

  notifyAll(): void {
    this.notify(...LIVE_TOPICS)
  }

  /** 注册连接,返回注销函数。首个连接启动兜底定时器。 */
  addClient(client: LiveClient): () => void {
    this.clients.add(client)
    if (this.fallbackHandle === null) {
      this.fallbackHandle = this.timers.setInterval(
        () => this.notify(...LIVE_FALLBACK_TOPICS),
        this.fallbackMs
      )
    }
    return () => this.removeClient(client)
  }

  removeClient(client: LiveClient): void {
    if (!this.clients.delete(client) || this.clients.size > 0) return
    if (this.fallbackHandle !== null) {
      this.timers.clearInterval(this.fallbackHandle)
      this.fallbackHandle = null
    }
    if (this.flushHandle !== null) {
      this.timers.clearTimeout(this.flushHandle)
      this.flushHandle = null
    }
    this.pending.clear()
  }

  private flush(): void {
    if (this.pending.size === 0) return
    const message: LiveInvalidateMessage = {
      type: "invalidate",
      topics: [...this.pending],
    }
    this.pending.clear()
    this.lastFlushAt = this.now()
    const data = JSON.stringify(message)
    for (const client of [...this.clients]) {
      try {
        client.send(data)
      } catch {
        // 坏连接由 WS 层的 close/ping 清理;广播不能因单个连接中断。
        this.removeClient(client)
      }
    }
  }
}

const g = globalThis as unknown as { __prayerLiveHub?: LiveHub }
export const liveHub: LiveHub =
  g.__prayerLiveHub ?? (g.__prayerLiveHub = new LiveHub())
