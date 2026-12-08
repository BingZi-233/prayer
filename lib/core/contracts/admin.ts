import type { ChannelId, ChatRef } from "../chat/types"
import type { GroupPolicy } from "../config/schema"
import type {
  ReflectionFilterStatus,
  ReflectionStatus,
  ReviewState,
  SessionMode,
} from "../db/models"

export type {
  ReflectionFilterStatus,
  ReflectionStatus,
  ReviewState,
  SessionMode,
}

export const RUNTIME_STATE_LABEL: Record<string, string> = {
  running: "运行中",
  degraded: "降级",
  stopped: "已停止",
  starting: "启动中",
  error: "错误",
}

export function isRuntimeOfflineState(state?: string | null): boolean {
  return !state || state === "stopped" || state === "starting"
}

export interface SessionDto {
  key: string
  sessionId: string | null
  active: boolean
  mode?: SessionMode
  epoch?: number
  humanMode: boolean
  humanSince: number | null
  lastAdminAt?: number | null
  lastQuestion: string | null
  updatedAt: number
}

/** 人工挂起等待时长文案(支持实时 now 传入，避免静态冻结) */
export function formatHandoffWait(
  since: number | null,
  now = Date.now(),
  withPrefix = false
): string {
  if (!since) return "人工中"
  const mins = Math.max(0, Math.floor((now - since) / 60_000))
  const core =
    mins < 1
      ? "刚转接"
      : mins < 60
        ? `${mins} 分`
        : `${Math.floor(mins / 60)} 小时 ${mins % 60} 分`
  return withPrefix && mins >= 1 ? `挂起 ${core}` : core
}

export interface ProactiveGroupDto {
  channel: ChannelId
  chatId: string
  policyKey: string
  groupId: number
  cursor: number
  totalCount: number
  msgCount: number
  lastMsgTs: number | null
  proactiveEnabled: boolean
  silenceMs: number
  override: boolean
}

export interface ProactiveReplyDto {
  id: number
  channel: ChannelId
  chatId: string
  groupId: number
  userId: string
  question: string
  answer: string
  quality: "ok" | "bad" | null
  ts: number
}

export interface ProactiveDataDto {
  config: {
    enabled: boolean
    anyGroupEnabled: boolean
    scanMs: number
    silenceMs: number
    maxPerScan: number
    candidateBudget: number
  }
  totalCount: number
  badCount: number
  groups: ProactiveGroupDto[]
  recent: ProactiveReplyDto[]
}

export interface ReflectionGroupProgressDto {
  channel: ChannelId
  chatId: string
  policyKey?: string
  groupId: number
  cursor: number
  reflectCount: number
  msgCount: number
  lastMsgTs: number | null
}

export interface GroupActivityRowDto {
  channel: ChannelId
  chatId: string
  policyKey: string
  groupId: number
  enabled: boolean
  msgCount: number
  lastMsgTs: number | null
  proactiveCount: number
  reflectCount: number
  policy: GroupPolicy | null
}

export interface GroupActivityGlobalsDto {
  proactiveEnabled: boolean
  proactiveSilenceMs: number
  handoffTimeoutMin: number
}

export interface TopicRankingDto {
  id: number
  title: string
  count: number
  lastTs: number
  samples: string[]
  kbCovered: boolean | null
}

export interface PluginDto {
  id: string
  name: string
  marketplace: string
  version: string
  scope: string
  enabled: boolean
  installedAt: string
  lastUpdated: string
  projectPath?: string
}

export interface AuditEventDto {
  id: number
  requestId: string
  actorType: string
  action: string
  route: string
  method: string
  result: "started" | "accepted" | "rejected" | "failed" | "partial"
  httpStatus: number | null
  detail?: Record<string, unknown>
  startedAt: number
  finishedAt: number | null
}

export interface AuditDataDto {
  events: AuditEventDto[]
  unfinishedCount: number
}

export interface KbSearchHitDto {
  id: number
  doc?: string
  content: string
  source: string | null
  distance: number
  withinPrefetchThreshold: boolean
}

export type EnabledChatsPatch = {
  add?: ChatRef[]
  remove?: ChatRef[]
}
