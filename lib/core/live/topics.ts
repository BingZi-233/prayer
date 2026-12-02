/**
 * 管理后台实时刷新协议(服务端 → 浏览器,单向)。
 * 只推「主题失效」,不推数据:客户端收到后重取既有 HTTP API。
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

export interface LiveInvalidateMessage {
  type: "invalidate"
  topics: LiveTopic[]
}

const TOPIC_SET: ReadonlySet<string> = new Set(LIVE_TOPICS)

export function isLiveTopic(value: unknown): value is LiveTopic {
  return typeof value === "string" && TOPIC_SET.has(value)
}

/** 解析服务端消息;不认识的形状返回 null,未知主题丢弃。 */
export function parseLiveMessage(raw: unknown): LiveInvalidateMessage | null {
  if (typeof raw !== "string") return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { type?: unknown }).type !== "invalidate" ||
    !Array.isArray((parsed as { topics?: unknown }).topics)
  ) {
    return null
  }
  const topics = (parsed as { topics: unknown[] }).topics.filter(isLiveTopic)
  return { type: "invalidate", topics }
}
