import { statSync } from "node:fs"
import { getAppContext } from "./app-context"
import type { OutboxRecord } from "./chat/outbox"
import { filesystemDbPath } from "./db/path"

export interface OverviewOutboxCounts {
  pending: number
  sending: number
  sent: number
  failed: number
}

export interface OverviewStorage {
  dbBytes: number
  walBytes: number
  shmBytes: number
}

/** /api/overview 的结果指标(今日 0 点起) */
export interface OverviewMetrics {
  since: number
  auto: number
  proactive: number
  handoff: number
  error: number
  operationalErrors: number
  blocked: number
  proactiveSilent: number
  autoResolutionRate: number | null
  proactiveBad: number
  usageCostUsd: number
  usageBudgetUsd: number
  outbox: OverviewOutboxCounts
  storage: OverviewStorage
}

export interface OverviewSnapshot {
  brandName?: string
  brandDescription?: string
  enabledChats: number
  reflectionCount: number
  /** 待审反思条数(积压提醒) */
  reflectionPendingCount: number
  humanSessions: number
  metrics: OverviewMetrics
}

export interface OverviewSource {
  cfg: {
    dbPath: string
    brandName?: string
    brandDescription?: string
    enabledChats: readonly unknown[]
    usageBudgetUsd: number
  }
  repo: {
    resolutionCounts(since: number): Record<string, number>
    usageDailyTotalCost(day: string): number
    proactiveBadCount(since: number): number
    countReflectionEntries(): number
    countReflectionsByStatus(): { pending: number }
    countHumanSessions(): number
    outbox: { statusCounts(): Record<OutboxRecord["status"], number> }
  }
}

function storageStats(path: string): OverviewStorage {
  const db = filesystemDbPath(path)
  if (!db) return { dbBytes: 0, walBytes: 0, shmBytes: 0 }
  return {
    dbBytes: fileSize(db),
    walBytes: fileSize(`${db}-wal`),
    shmBytes: fileSize(`${db}-shm`),
  }
}

function fileSize(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

/** 构造 /api/overview 响应体。route 与 live provider 共用,保证形状一致。 */
export function buildOverview(
  { cfg, repo }: OverviewSource,
  now: Date = new Date()
): OverviewSnapshot {
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const since = dayStart.getTime()
  const counts = repo.resolutionCounts(since)
  const auto = counts.auto ?? 0
  const proactive = counts.proactive ?? 0
  const handoff = counts.handoff ?? 0
  const error = counts.error ?? 0
  const operationalErrors = counts.operational_error ?? 0
  const blocked = counts.blocked ?? 0
  // 合格自动解决率:后台运维错误只进 operationalErrors,不进入业务结果分母。
  const denom = auto + proactive + handoff + error
  const autoResolutionRate = denom > 0 ? auto / denom : null
  const day = now.toISOString().slice(0, 10)
  const usageCost = repo.usageDailyTotalCost(day)
  const proactiveBad = repo.proactiveBadCount(since)
  const outbox = repo.outbox.statusCounts()
  const storage = storageStats(cfg.dbPath)

  return {
    brandName: cfg.brandName,
    brandDescription: cfg.brandDescription,
    enabledChats: cfg.enabledChats.length,
    reflectionCount: repo.countReflectionEntries(),
    reflectionPendingCount: repo.countReflectionsByStatus().pending,
    humanSessions: repo.countHumanSessions(),
    metrics: {
      since,
      auto,
      proactive,
      handoff,
      error,
      operationalErrors,
      blocked,
      proactiveSilent: counts.proactive_silent ?? 0,
      autoResolutionRate,
      proactiveBad,
      usageCostUsd: usageCost,
      usageBudgetUsd: cfg.usageBudgetUsd,
      outbox,
      storage,
    },
  }
}

/** 读当前 AppContext 构造概览。上下文未就绪时抛错,live provider 据此降级为 invalidate。 */
export function getOverview(): OverviewSnapshot {
  return buildOverview(getAppContext())
}
