import type { ChannelId } from "./chat/types"
import { redactSensitive } from "./log-context"

type LogLevel = "info" | "warn" | "error"

/**
 * 结构化日志条目(ring buffer + 管理后台)。
 * 纯时间线:每次写入都是一条独立记录,不做去重合并、不做错误分类。
 */
export interface LogEntry {
  /** 进程内单调递增序号,WS 增量去重用;clear() 不重置 */
  seq: number
  ts: number
  level: LogLevel
  /** 列表默认展示的人话摘要 */
  msg: string
  scope?: string
  /** 通道 + 会话 id（chat-ref）；新写入优先 */
  channel?: ChannelId
  chatId?: string
  /**
   * @deprecated 用 channel+chatId；仅旧 ring / 回读兼容
   */
  groupId?: number
  sessionKey?: string
  /** 上游原文(含多行 stack),后台展开时展示 */
  raw?: string
}

interface LogMeta {
  scope?: string
  channel?: ChannelId
  chatId?: string
  /** @deprecated 用 channel+chatId */
  groupId?: number
  sessionKey?: string
  raw?: string
}

const MAX = 2000
/** Keep the in-memory ring and /api/logs response bounded per field. */
export const MAX_LOG_MESSAGE_CHARS = 1_000
export const MAX_LOG_RAW_CHARS = 4_000
export const MAX_LOG_CONTEXT_CHARS = 256

function bounded(value: string, max: number): string {
  const redacted = redactSensitive(value)
  return redacted.length > max ? `${redacted.slice(0, max - 1)}…` : redacted
}

function boundField(
  value: string | undefined,
  max: number
): string | undefined {
  if (value === undefined) return undefined
  return bounded(value, max)
}

/**
 * 管理面展示用:再脱敏/截断,并去掉与 msg 相同的 raw。
 * /api/logs 与 WS 增量共用,保证两条路径条目形状一致。
 */
export function presentLogEntry(e: LogEntry): LogEntry {
  const msg = boundField(e.msg, MAX_LOG_MESSAGE_CHARS) ?? ""
  const raw = boundField(e.raw, MAX_LOG_RAW_CHARS)
  return {
    ...e,
    scope: boundField(e.scope, MAX_LOG_CONTEXT_CHARS),
    chatId: boundField(e.chatId, MAX_LOG_CONTEXT_CHARS),
    sessionKey: boundField(e.sessionKey, MAX_LOG_CONTEXT_CHARS),
    msg,
    raw: raw !== msg ? raw : undefined,
  }
}

/** 会话标识：优先 channel:chatId，回退旧 groupId */
function chatIdentity(
  e: Pick<LogEntry, "channel" | "chatId" | "groupId">
): string {
  if (e.channel && e.chatId) return `${e.channel}:${e.chatId}`
  if (e.groupId != null) return `qq:${e.groupId}`
  return ""
}

/** 供单测/导出:格式化一行 stdout */
export function consoleLine(e: LogEntry): string {
  const bits: string[] = []
  if (e.scope) bits.push(`[${e.scope}]`)
  const chat = chatIdentity(e)
  if (chat) bits.push(`会话=${chat}`)
  const head = bits.length ? bits.join(" ") + " " : ""
  // 优先 raw 首行(含上游原始文案),回退 msg
  const first = (e.raw ?? e.msg ?? "").split("\n")[0].slice(0, 300)
  return `${head}${first}`
}

class RingLogger {
  private buf: LogEntry[] = []
  /** 进程内计数,clear() 不回头 */
  private nextSeq = 0
  /** captureConsole 前保存的原始 console,emit 时写 pm2 不回环 */
  private origConsole: {
    log: (...a: unknown[]) => void
    warn: (...a: unknown[]) => void
    error: (...a: unknown[]) => void
  } | null = null
  private listeners = new Set<(entry: LogEntry) => void>()

  /** 订阅新写入的日志条目(实时刷新用),返回取消函数。监听器异常被吞掉。 */
  onEntry(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setOrigConsole(c: RingLogger["origConsole"] | null): void {
    this.origConsole = c
  }

  /** 兼容旧 API:纯字符串日志 */
  log(level: LogLevel, msg: string): void {
    this.emit({ level, msg })
  }

  info(msg: string, meta?: LogMeta): void {
    this.emit({ level: "info", msg, ...meta })
  }

  warn(msg: string, meta?: LogMeta): void {
    this.emit({ level: "warn", msg, ...meta })
  }

  error(msg: string, meta?: LogMeta): void {
    this.emit({ level: "error", msg, ...meta })
  }

  /** 写入一条日志;始终 append,返回该条目 */
  emit(
    partial: { level: LogLevel; msg: string } & Partial<LogEntry> & LogMeta
  ): LogEntry {
    const entry: LogEntry = {
      seq: ++this.nextSeq,
      ts: Date.now(),
      level: partial.level,
      msg: bounded(partial.msg, MAX_LOG_MESSAGE_CHARS),
      scope:
        partial.scope === undefined
          ? undefined
          : bounded(partial.scope, MAX_LOG_CONTEXT_CHARS),
      channel: partial.channel,
      chatId:
        partial.chatId === undefined
          ? undefined
          : bounded(partial.chatId, MAX_LOG_CONTEXT_CHARS),
      groupId: partial.groupId,
      sessionKey:
        partial.sessionKey === undefined
          ? undefined
          : bounded(partial.sessionKey, MAX_LOG_CONTEXT_CHARS),
      raw:
        partial.raw === undefined
          ? undefined
          : bounded(partial.raw, MAX_LOG_RAW_CHARS),
    }
    this.buf.push(entry)
    if (this.buf.length > MAX) this.buf.splice(0, this.buf.length - MAX)
    this.writeStdout(entry)
    for (const listener of this.listeners) {
      try {
        listener(entry)
      } catch {
        // 观察者不能让写日志失败,也不能再写日志(回环)。
      }
    }
    return entry
  }

  private writeStdout(e: LogEntry): void {
    const line = consoleLine(e)
    const o = this.origConsole
    if (!o) return // 未 patch 前不写,避免与调用方 console 重复
    if (e.level === "error") o.error(line)
    else if (e.level === "warn") o.warn(line)
    else o.log(line)
  }

  tail(): LogEntry[] {
    return this.buf.map((e) => ({ ...e }))
  }

  clear(): void {
    this.buf = []
  }
}

const g = globalThis as unknown as {
  __agentLogger?: RingLogger
  __consolePatched?: boolean
}
export const logger: RingLogger =
  g.__agentLogger ?? (g.__agentLogger = new RingLogger())

// 一次性捕获 console 输出到 ring buffer(SDK/agent 的日志也进来)
export function captureConsole(): void {
  if (g.__consolePatched) return
  g.__consolePatched = true

  const orig = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
  }
  logger.setOrigConsole(orig)

  const fmt = (a: unknown): string => {
    if (typeof a === "string") return a
    if (a instanceof Error) return `${a.message}\n${a.stack ?? ""}`
    try {
      return JSON.stringify(a)
    } catch {
      return String(a)
    }
  }

  const wrap = (level: LogLevel) => {
    return (...args: unknown[]) => {
      const msg = args.map(fmt).join(" ")
      // 直接 emit 进 ring;stdout 由 emit→writeStdout 打一次,避免双份
      logger.emit({
        level,
        msg,
        raw: level === "error" || level === "warn" ? msg : undefined,
      })
    }
  }

  console.log = wrap("info")
  console.warn = wrap("warn")
  console.error = wrap("error")
}
