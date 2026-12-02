import { LIVE_LOG_LIMIT, LIVE_TOPICS, type LiveTopic } from "./topics.ts"

/**
 * 实时刷新中枢:收集各写入点的主题变更,~300ms 合并后广播给已连接的后台页面。
 *
 * 有 snapshot provider 的主题(status/overview/usage)在 flush 时算一次
 * 快照并推 `data`;有增量缓冲的主题(logs)随 flush 推 `append`;其余仍推
 * `invalidate`。provider 由 Next 侧注册(hub 不能 import runtime/logger/DB)。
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
/** 时间派生字段(rx=Ns ago、会话 active、lag、overview.since、usage.day)与零散无事件写入的兜底 */
export const LIVE_FALLBACK_MS = 60_000
export const LIVE_FALLBACK_TOPICS: LiveTopic[] = [
  "status",
  "overview",
  "usage",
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

function encodeInvalidate(topics: LiveTopic[]): string {
  return JSON.stringify({ type: "invalidate", topics })
}

function encodeData(topic: LiveTopic, data: unknown): string {
  return JSON.stringify({ type: "data", topic, data })
}

function encodeAppend(topic: LiveTopic, entries: unknown[]): string {
  return JSON.stringify({ type: "append", topic, entries })
}

export class LiveHub {
  private readonly clients = new Set<LiveClient>()
  private readonly pending = new Set<LiveTopic>()
  private readonly providers = new Map<LiveTopic, () => unknown>()
  private readonly appends = new Map<LiveTopic, unknown[]>()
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

  /** 注册快照 provider。flush 与新连接会调用;抛错降级为对该主题发 invalidate。 */
  registerProvider(topic: LiveTopic, provider: () => unknown): void {
    this.providers.set(topic, provider)
  }

  /**
   * 缓冲一条增量(logs)。无连接时直接丢弃(重连会 HTTP 整份补拉)。
   * 上限 LIVE_LOG_LIMIT,超出丢最旧。随后按 notify 同一套合并/节流推出。
   */
  enqueue(topic: LiveTopic, entry: unknown): void {
    if (this.clients.size === 0) return
    const buf = this.appends.get(topic) ?? []
    buf.push(entry)
    if (buf.length > LIVE_LOG_LIMIT) {
      buf.splice(0, buf.length - LIVE_LOG_LIMIT)
    }
    this.appends.set(topic, buf)
    this.notify(topic)
  }

  /** 标记主题变更;无连接时直接丢弃(重连会全量补拉)。合并 + 节流后广播。 */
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

  /** 注册连接,返回注销函数。立即给该连接推一份 provider 快照;首个连接启动兜底定时器。 */
  addClient(client: LiveClient): () => void {
    this.clients.add(client)
    this.pushSnapshots(client)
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
    this.appends.clear()
  }

  private pushSnapshots(client: LiveClient): void {
    const failed: LiveTopic[] = []
    for (const [topic, provider] of this.providers) {
      const encoded = this.encodeProvider(topic, provider)
      if (encoded === null) {
        failed.push(topic)
        continue
      }
      this.sendTo(client, encoded)
    }
    if (failed.length > 0) this.sendTo(client, encodeInvalidate(failed))
  }

  /** provider 抛错、返回 undefined、或无法序列化时返回 null,调用方降级为 invalidate。 */
  private encodeProvider(
    topic: LiveTopic,
    provider: () => unknown
  ): string | null {
    try {
      const data = provider()
      if (data === undefined) return null
      return encodeData(topic, data)
    } catch {
      return null
    }
  }

  private flush(): void {
    if (this.pending.size === 0) return
    const topics = [...this.pending]
    this.pending.clear()
    this.lastFlushAt = this.now()

    const invalidate: LiveTopic[] = []
    const messages: string[] = []
    for (const topic of topics) {
      const provider = this.providers.get(topic)
      if (provider) {
        const encoded = this.encodeProvider(topic, provider)
        if (encoded === null) invalidate.push(topic)
        else messages.push(encoded)
        continue
      }
      const buf = this.appends.get(topic)
      if (buf && buf.length > 0) {
        this.appends.set(topic, [])
        messages.push(encodeAppend(topic, buf))
        continue
      }
      invalidate.push(topic)
    }
    if (invalidate.length > 0) messages.push(encodeInvalidate(invalidate))
    for (const data of messages) this.broadcast(data)
  }

  private broadcast(data: string): void {
    for (const client of [...this.clients]) this.sendTo(client, data)
  }

  private sendTo(client: LiveClient, data: string): void {
    try {
      client.send(data)
    } catch {
      // 坏连接由 WS 层的 close/ping 清理;广播不能因单个连接中断。
      this.removeClient(client)
    }
  }
}

const g = globalThis as unknown as { __prayerLiveHub?: LiveHub }
export const liveHub: LiveHub =
  g.__prayerLiveHub ?? (g.__prayerLiveHub = new LiveHub())
