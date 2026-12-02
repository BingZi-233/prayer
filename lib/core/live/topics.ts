/**
 * 管理后台实时刷新协议(服务端 → 浏览器,单向)。
 *
 * 消息类型:
 * - `invalidate`: 主题失效,客户端重取既有 HTTP API(sessions/groups 等)
 * - `data`: 主题快照,`status`/`overview`/`usage`(连上立刻推一份,之后随 flush 再推)
 * - `append`: 增量条目,目前仅 `logs`(只推新增;断线缺口靠 HTTP 整份重取补)
 *
 * 本文件无依赖,服务端(含 Node 原生类型剥离加载的 server.ts 链路)与浏览器共用。
 */
export const LIVE_TOPICS = [
  "status",
  "overview",
  "usage",
  "ranking",
  "sessions",
  "groups",
  "logs",
  "audit",
  "reflection",
] as const

export type LiveTopic = (typeof LIVE_TOPICS)[number]

export const LIVE_PATH = "/api/live"

/** 日志增量缓冲与客户端列表上限,与 logger ring 一致 */
export const LIVE_LOG_LIMIT = 2000

export interface LiveInvalidateMessage {
  type: "invalidate"
  topics: LiveTopic[]
}

export interface LiveDataMessage {
  type: "data"
  topic: LiveTopic
  data: unknown
}

export interface LiveAppendMessage {
  type: "append"
  topic: LiveTopic
  entries: unknown[]
}

export type LiveMessage =
  LiveInvalidateMessage | LiveDataMessage | LiveAppendMessage

const TOPIC_SET: ReadonlySet<string> = new Set(LIVE_TOPICS)

export function isLiveTopic(value: unknown): value is LiveTopic {
  return typeof value === "string" && TOPIC_SET.has(value)
}

function parseInvalidate(parsed: object): LiveInvalidateMessage | null {
  const topics = (parsed as { topics?: unknown }).topics
  if (!Array.isArray(topics)) return null
  return { type: "invalidate", topics: topics.filter(isLiveTopic) }
}

function parseData(parsed: object): LiveDataMessage | null {
  if (!("data" in parsed)) return null
  const topic = (parsed as { topic?: unknown }).topic
  if (!isLiveTopic(topic)) return null
  return { type: "data", topic, data: (parsed as { data: unknown }).data }
}

function parseAppend(parsed: object): LiveAppendMessage | null {
  const topic = (parsed as { topic?: unknown }).topic
  const entries = (parsed as { entries?: unknown }).entries
  if (!isLiveTopic(topic) || !Array.isArray(entries)) return null
  return { type: "append", topic, entries }
}

/** 解析服务端消息;坏形状或未知 type 返回 null(调用方忽略)。未知主题丢弃。 */
export function parseLiveMessage(raw: unknown): LiveMessage | null {
  if (typeof raw !== "string") return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object") return null
  const type = (parsed as { type?: unknown }).type
  if (type === "invalidate") return parseInvalidate(parsed)
  if (type === "data") return parseData(parsed)
  if (type === "append") return parseAppend(parsed)
  return null
}
