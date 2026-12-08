/** 数据访问层的业务返回类型；数据库原始列类型留在各领域模块中。 */
export interface KbHit {
  id: number
  content: string
  source: string | null
  distance: number
}

/**
 * searchBaseKb 的命中：额外带 doc 相对路径。
 * 升格的第二阶段据此定位 canonical 文档并决定 merge 还是 new，
 * 所以只有基础知识库检索需要它；searchKb 保持 KbHit。
 */
export interface KbBaseHit extends KbHit {
  doc: string
}

type ProactiveQuality = "ok" | "bad" | null
export type ReflectionStatus = "pending" | "approved" | "rejected"
/** 反思页的展示筛选；history 是已完成评审但不再参与升格的账本条目。 */
export type ReflectionFilterStatus = ReflectionStatus | "history"

export interface ChatRef {
  channel: string
  chatId: string
}

/** 最近消息的公共内容字段；时间均为毫秒时间戳。 */
export interface GroupMessage {
  userId: string
  senderRole: string | null
  text: string
  createdAt: number
}
export interface UserMessage {
  text: string
  createdAt: number
  messageId: string | null
  id: number
}
export interface MemberMessage {
  id: number
  userId: string
  text: string
  createdAt: number
  messageId: string | null
}
export interface ChatActivity extends ChatRef {
  count: number
  lastTs: number
}
export interface ChatCursor extends ChatRef {
  cursor: number
}
/** 自动升格评审账本;null = 未评审。legacy = 存量整理产物,不参与自动升格。 */
export type ReviewState = "accepted" | "declined" | "failed" | "legacy"

export interface ReflectionEntry {
  id: number
  content: string
  channel: string | null
  chatId: string | null
  ts: number | null
  question: string | null
  answer: string | null
  status: ReflectionStatus
  reviewState: ReviewState | null
  reviewAttempts: number
  reviewNote: string | null
}
export interface ReflectionSummary extends ReflectionEntry {
  contentLen: number
}
export interface ProactiveReply extends ChatRef {
  id: number
  userId: string
  question: string
  answer: string
  quality: ProactiveQuality
  ts: number
}
export interface QuestionTopic {
  id: number
  title: string
}
export interface TopicRanking extends QuestionTopic {
  count: number
  lastTs: number
}
export interface UsageTotals {
  count: number
  cacheRead: number
  cacheCreation: number
  input: number
  output: number
  costUsd: number
}
export interface DailyUsage extends UsageTotals {
  site: string
}
export interface ToolUsage {
  tool: string
  runs: number
  calls: number
}
export interface DailyToolUsage extends ToolUsage {
  site: string
}
export type SessionMode =
  "bot_idle" | "bot_processing" | "handoff_waiting" | "handoff_active"

export interface SessionSummary {
  key: string
  sessionId: string | null
  active: boolean
  mode: SessionMode
  epoch: number
  humanMode: boolean
  humanSince: number | null
  lastAdminAt: number | null
  lastQuestion: string | null
  updatedAt: number
}
export interface OpenTicket {
  id: number
  sessionKey: string
  summary: string
  createdAt: number
}
export interface Ticket extends OpenTicket {
  status: string
}
