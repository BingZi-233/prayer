import type Database from "better-sqlite3"
import { tableExists } from "../migrations/helpers.ts"

export const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 反思循环 5 分钟扫描尾部的时间窗清理(消费方口径)。
 * poller 自己调 repo.prune*,不走 applyRetention。
 */
export const RETENTION_RESOLUTION_MS = 90 * DAY_MS
/** proactive_replies:主动回复页是近期插话/计数视角 */
export const RETENTION_PROACTIVE_MS = 90 * DAY_MS
/** seen_messages:入站去重,OneBot 重推发生在秒级 */
export const RETENTION_SEEN_MS = 7 * DAY_MS

/**
 * Conservative defaults for data that is only used by the admin views or
 * background reports. The maintenance command is dry-run by default.
 */
export const DEFAULT_RETENTION_POLICY = Object.freeze({
  reflectCompactionsDays: 180,
  questionOccurrencesDays: 365,
  questionTopicsDays: 365,
  usageDays: 730,
  sessionsDays: 365,
  outboxSentDays: 90,
  adminAuditEventsDays: 365,
  transcriptsDays: 90,
})

export type RetentionPolicy = Readonly<{
  reflectCompactionsDays: number
  questionOccurrencesDays: number
  questionTopicsDays: number
  usageDays: number
  sessionsDays: number
  outboxSentDays: number
  adminAuditEventsDays: number
  transcriptsDays: number
}>

type RetentionTableReport = Readonly<{
  table: string
  available: boolean
  cutoff: number | string
  candidates: number
  protected?: number
  detail?: string
}>

export type RetentionReport = Readonly<{
  now: number
  policy: RetentionPolicy
  tables: RetentionTableReport[]
  totalCandidates: number
}>

export type RetentionApplyResult = Readonly<{
  before: RetentionReport
  deleted: Record<string, number>
  after: RetentionReport
}>

type TableSpec = Readonly<{
  table: string
  requires?: readonly string[]
  cutoff: (now: number, policy: RetentionPolicy) => number | string
  countSql: string
  deleteSql: string
  args: (
    cutoff: number | string,
    now: number,
    policy: RetentionPolicy
  ) => unknown[]
  detail?: string
}>

export const daysAgo = (now: number, days: number): number =>
  now - days * DAY_MS

const utcDay = (ts: number): string => new Date(ts).toISOString().slice(0, 10)

export function validateClock(now: number): void {
  if (!Number.isFinite(now)) throw new Error("保留检查时间必须是有限数字")
}

export function validateDays(value: number, name: string): void {
  // A bounded integer keeps a typo from turning a cleanup into a future-row
  // delete. One hundred years is well beyond any supported audit window.
  if (!Number.isInteger(value) || value < 1 || value > 36_500)
    throw new Error(`${name} 必须是 1 到 36500 之间的整数`)
}

function validatePolicy(policy: RetentionPolicy): void {
  validateDays(policy.reflectCompactionsDays, "reflectCompactionsDays")
  validateDays(policy.questionOccurrencesDays, "questionOccurrencesDays")
  validateDays(policy.questionTopicsDays, "questionTopicsDays")
  validateDays(policy.usageDays, "usageDays")
  validateDays(policy.sessionsDays, "sessionsDays")
  validateDays(policy.outboxSentDays, "outboxSentDays")
  validateDays(policy.adminAuditEventsDays, "adminAuditEventsDays")
  validateDays(policy.transcriptsDays, "transcriptsDays")
}

const TABLES: readonly TableSpec[] = [
  {
    table: "reflect_compactions",
    cutoff: (now, policy) => daysAgo(now, policy.reflectCompactionsDays),
    countSql: "SELECT COUNT(*) AS n FROM reflect_compactions WHERE ts < ?",
    deleteSql: "DELETE FROM reflect_compactions WHERE ts < ?",
    args: (cutoff) => [cutoff],
    detail: "反思替换审计(旧整理快照与历史拆分记录),避免大 JSON 长期占用数据库",
  },
  {
    table: "question_occurrences",
    cutoff: (now, policy) => daysAgo(now, policy.questionOccurrencesDays),
    countSql: "SELECT COUNT(*) AS n FROM question_occurrences WHERE msg_ts < ?",
    deleteSql: "DELETE FROM question_occurrences WHERE msg_ts < ?",
    args: (cutoff) => [cutoff],
    detail: "主题排行的原始出现记录",
  },
  {
    table: "question_topics",
    cutoff: (now, policy) => daysAgo(now, policy.questionTopicsDays),
    countSql:
      "SELECT COUNT(*) AS n FROM question_topics t WHERE t.updated_at < ? AND NOT EXISTS (SELECT 1 FROM question_occurrences o WHERE o.topic_id = t.id AND o.msg_ts >= ?)",
    deleteSql:
      "DELETE FROM question_topics WHERE updated_at < ? AND NOT EXISTS (SELECT 1 FROM question_occurrences o WHERE o.topic_id = question_topics.id AND o.msg_ts >= ?)",
    requires: ["question_occurrences"],
    args: (cutoff, now, policy) => [
      cutoff,
      daysAgo(now, policy.questionOccurrencesDays),
    ],
    detail: "仅删除过期且已无出现记录的孤立主题",
  },
  {
    table: "usage_daily",
    cutoff: (now, policy) => utcDay(daysAgo(now, policy.usageDays)),
    countSql: "SELECT COUNT(*) AS n FROM usage_daily WHERE day < ?",
    deleteSql: "DELETE FROM usage_daily WHERE day < ?",
    args: (cutoff) => [cutoff],
    detail: "按 UTC 日聚合的模型用量",
  },
  {
    table: "tool_stats_daily",
    cutoff: (now, policy) => utcDay(daysAgo(now, policy.usageDays)),
    countSql: "SELECT COUNT(*) AS n FROM tool_stats_daily WHERE day < ?",
    deleteSql: "DELETE FROM tool_stats_daily WHERE day < ?",
    args: (cutoff) => [cutoff],
    detail: "按 UTC 日聚合的工具用量",
  },
  {
    table: "outbox_messages",
    cutoff: (now, policy) => daysAgo(now, policy.outboxSentDays),
    countSql:
      "SELECT COUNT(*) AS n FROM outbox_messages WHERE status = 'sent' AND sent_at IS NOT NULL AND sent_at < ?",
    deleteSql:
      "DELETE FROM outbox_messages WHERE status = 'sent' AND sent_at IS NOT NULL AND sent_at < ?",
    args: (cutoff) => [cutoff],
    detail:
      "仅清理超过窗口的已成功投递记录；pending、sending、failed 记录保留以便重试和排障",
  },
  {
    table: "admin_audit_events",
    cutoff: (now, policy) => daysAgo(now, policy.adminAuditEventsDays),
    countSql:
      "SELECT COUNT(*) AS n FROM admin_audit_events WHERE started_at < ?",
    deleteSql: "DELETE FROM admin_audit_events WHERE started_at < ?",
    args: (cutoff) => [cutoff],
    detail: "管理变更审计记录按开始时间保留；仅在显式保留清理时删除",
  },
]

function sessionSpec(
  db: Database.Database,
  now: number,
  policy: RetentionPolicy
): TableRetentionPlan | null {
  // Both tables are referenced by the candidate predicate.  Returning a plan
  // when `sessions` is absent would make the read-only report look partial and
  // make applyRetention throw halfway through a maintenance run.
  if (!tableExists(db, "tickets") || !tableExists(db, "sessions")) return null
  const cutoff = daysAgo(now, policy.sessionsDays)
  const where =
    // tickets 没有 FK/cascade；保护任何历史工单，避免删会话后留下孤儿工单。
    "updated_at < ? AND human_mode = 0 AND resume_id IS NULL AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.session_key = sessions.key)"
  return {
    table: "sessions",
    cutoff,
    countSql: `SELECT COUNT(*) AS n FROM sessions WHERE ${where}`,
    deleteSql: `DELETE FROM sessions WHERE ${where}`,
    args: [cutoff],
    detail:
      "仅删除过期、非人工、无续接指针且没有任何工单的会话；其余旧会话受保护",
  }
}

type TableRetentionPlan = Readonly<{
  table: string
  cutoff: number | string
  countSql: string
  deleteSql: string
  args: unknown[]
  detail?: string
}>

function readCount(
  db: Database.Database,
  sql: string,
  args: readonly unknown[]
): number {
  const statement = db.prepare(sql)
  const row = Reflect.apply(statement.get, statement, args) as
    { n?: unknown } | undefined
  return Number(row?.n ?? 0)
}

function plans(
  db: Database.Database,
  now: number,
  policy: RetentionPolicy
): TableRetentionPlan[] {
  const out: TableRetentionPlan[] = []
  for (const spec of TABLES) {
    if (
      !tableExists(db, spec.table) ||
      spec.requires?.some((table) => !tableExists(db, table))
    )
      continue
    const cutoff = spec.cutoff(now, policy)
    out.push({
      table: spec.table,
      cutoff,
      countSql: spec.countSql,
      deleteSql: spec.deleteSql,
      args: spec.args(cutoff, now, policy),
      detail: spec.detail,
    })
  }
  const session = sessionSpec(db, now, policy)
  if (session) out.push(session)
  return out
}

export function inspectRetention(
  db: Database.Database,
  now = Date.now(),
  policy: RetentionPolicy = DEFAULT_RETENTION_POLICY
): RetentionReport {
  validateClock(now)
  validatePolicy(policy)
  const tables: RetentionTableReport[] = []
  for (const plan of plans(db, now, policy)) {
    const candidates = readCount(db, plan.countSql, plan.args)
    const old =
      plan.table === "sessions"
        ? readCount(
            db,
            "SELECT COUNT(*) AS n FROM sessions WHERE updated_at < ?",
            [plan.cutoff]
          )
        : candidates
    tables.push({
      table: plan.table,
      available: true,
      cutoff: plan.cutoff,
      candidates,
      ...(plan.table === "sessions"
        ? { protected: Math.max(0, old - candidates) }
        : {}),
      detail: plan.detail,
    })
  }
  // Missing tables are reported explicitly so an old/partial database cannot
  // look clean merely because a query was skipped.
  for (const table of [...TABLES.map((spec) => spec.table), "sessions"]) {
    if (tables.some((row) => row.table === table)) continue
    const spec = TABLES.find((item) => item.table === table)
    const cutoff =
      table === "sessions"
        ? daysAgo(now, policy.sessionsDays)
        : (spec?.cutoff(now, policy) ?? now)
    tables.push({
      table,
      available: false,
      cutoff,
      candidates: 0,
      detail: "表不存在，未执行清理",
    })
  }
  return {
    now,
    policy,
    tables,
    totalCandidates: tables.reduce((sum, row) => sum + row.candidates, 0),
  }
}

export function applyRetention(
  db: Database.Database,
  now = Date.now(),
  policy: RetentionPolicy = DEFAULT_RETENTION_POLICY
): RetentionApplyResult {
  validateClock(now)
  validatePolicy(policy)
  const before = inspectRetention(db, now, policy)
  // Cleanup is intentionally all-or-nothing.  A partial/old database must be
  // repaired or migrated first; silently deleting the tables that happen to
  // exist would make the retention report impossible to audit.
  const missing = before.tables
    .filter((table) => !table.available)
    .map((table) => table.table)
  if (missing.length > 0)
    throw new Error(`保留清理需要完整数据库；缺少表: ${missing.join(", ")}`)
  const deleted: Record<string, number> = {}
  const run = db.transaction(() => {
    for (const plan of plans(db, now, policy)) {
      const info = db.prepare(plan.deleteSql).run(...plan.args)
      deleted[plan.table] = Number(info.changes)
    }
  })
  run()
  return { before, deleted, after: inspectRetention(db, now, policy) }
}
