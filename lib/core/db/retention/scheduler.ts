import { emitErrorSafely } from "../../bus"
import type { ChatRef } from "../../chat/types"
import { startIntervalScan } from "../../interval-scan"
import type { Repo } from "../repo"
import {
  DAY_MS,
  RETENTION_PROACTIVE_MS,
  RETENTION_RESOLUTION_MS,
  RETENTION_SEEN_MS,
} from "./tables"

export interface OperationalRetentionDeps {
  repo: Repo
  enabledChats?: ChatRef[]
  /** 扫描间隔(ms)；默认 30 分钟。 */
  intervalMs?: number
  /** group_messages 最短保留窗口(ms)；默认 24 小时(同时受 topic 游标保护)。 */
  groupMessageKeepMs?: number
  now?: () => number
}

const DEFAULT_RETENTION_SCAN_MS = 30 * 60_000
const DEFAULT_GROUP_MESSAGE_KEEP_MS = DAY_MS
const OUTBOX_SENT_KEEP_MS = 30 * DAY_MS
const OUTBOX_DEAD_KEEP_MS = 30 * DAY_MS

/**
 * 高频运行表独立保留清理任务:
 * 将 group_messages / resolution_events / proactive_replies / seen_messages / outbox_messages
 * 的周期性清理从反思轮询中解耦，避免反思异常或关闭时数据库无界膨胀。
 */
export function runOperationalRetentionOnce(
  deps: OperationalRetentionDeps
): void {
  const now = (deps.now ?? Date.now)()
  const keepGroupMs = deps.groupMessageKeepMs ?? DEFAULT_GROUP_MESSAGE_KEEP_MS
  const minTopic = deps.repo.minTopicCursor(deps.enabledChats ?? [])
  const groupCutoff =
    minTopic > 0 ? Math.min(now - keepGroupMs, minTopic) : now - keepGroupMs
  if (groupCutoff > 0) deps.repo.pruneGroupMessages(groupCutoff)
  deps.repo.pruneResolutionEvents(now - RETENTION_RESOLUTION_MS)
  deps.repo.pruneProactiveReplies(now - RETENTION_PROACTIVE_MS)
  deps.repo.pruneSeenMessages(now - RETENTION_SEEN_MS)
  deps.repo.outbox.pruneOutboxMessages(
    now - OUTBOX_SENT_KEEP_MS,
    now - OUTBOX_DEAD_KEEP_MS
  )
}

export function registerOperationalRetention(
  deps: OperationalRetentionDeps
): () => void {
  return startIntervalScan({
    intervalMs: deps.intervalMs ?? DEFAULT_RETENTION_SCAN_MS,
    scan: async () => runOperationalRetentionOnce(deps),
    onError: (err) =>
      emitErrorSafely({
        scope: "db.retention",
        err,
        userVisible: false,
      }),
  })
}
