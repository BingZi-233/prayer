import type { SessionRow } from "../rows.ts"
import type { SessionMode, SessionSummary } from "../models.ts"
import type { SqliteContext } from "../context.ts"

const VALID_MODES = new Set<SessionMode>([
  "bot_idle",
  "bot_processing",
  "handoff_waiting",
  "handoff_active",
])

function normalizeMode(
  raw: string | undefined,
  humanMode: number
): SessionMode {
  if (humanMode) {
    return raw === "handoff_active" ? "handoff_active" : "handoff_waiting"
  }
  if (raw && VALID_MODES.has(raw as SessionMode)) {
    const mode = raw as SessionMode
    return mode === "handoff_waiting" || mode === "handoff_active"
      ? "bot_idle"
      : mode
  }
  return "bot_idle"
}

export interface SessionStateSnapshot {
  key: string
  mode: SessionMode
  epoch: number
  humanMode: boolean
  humanSince: number | null
  lastAdminAt: number | null
  resumeId: string | null
  sessionId: string | null
}

/** 会话显式状态机、并发纪元锁与续接指针；不负责消息缓冲和工单生命周期。 */
export class SessionsRepository {
  constructor(private readonly sql: SqliteContext) {}

  getSessionState(key: string): SessionStateSnapshot | undefined {
    const row = this.sql
      .prepare<SessionRow>(
        `SELECT key, session_id, resume_id, human_mode, human_since, last_question,
                mode, epoch, last_user_at, last_bot_reply_at, last_admin_at, updated_at
           FROM sessions WHERE key = ?`
      )
      .get(key)
    if (!row) return undefined
    return {
      key: row.key,
      mode: normalizeMode(row.mode, row.human_mode),
      epoch: row.epoch ?? 0,
      humanMode: !!row.human_mode,
      humanSince: row.human_since,
      lastAdminAt: row.last_admin_at ?? null,
      resumeId: row.resume_id,
      sessionId: row.session_id,
    }
  }

  // 记住主链路会话:session_id(展示,网页读 transcript)、resume_id(续接)与 last_bot_reply_at 同步写入
  setSessionId(key: string, sessionId: string): void {
    this.sql
      .prepare(
        `INSERT INTO sessions (key, session_id, resume_id, mode, last_bot_reply_at, updated_at)
         VALUES (?, ?, ?, 'bot_idle', unixepoch('subsec')*1000, unixepoch('subsec')*1000)
         ON CONFLICT(key) DO UPDATE SET
           session_id = excluded.session_id,
           resume_id = excluded.resume_id,
           mode = CASE WHEN human_mode = 1 THEN mode ELSE 'bot_idle' END,
           last_bot_reply_at = excluded.last_bot_reply_at,
           updated_at = excluded.updated_at`
      )
      .run(key, sessionId, sessionId)
  }

  /**
   * 带纪元守卫的回合提交:仅当会话未切入人工模式且 epoch 与回合启动时一致才写回续接指针。
   * 返回 false 表示回合执行途中发生了重置或转人工，调用方应丢弃过时自动回复。
   */
  completeTurnIfEpoch(
    key: string,
    expectedEpoch: number,
    sessionId?: string
  ): boolean {
    return this.sql.transaction(() => {
      const cur = this.sql
        .prepare<{ human_mode: number; epoch: number }>(
          "SELECT human_mode, epoch FROM sessions WHERE key = ?"
        )
        .get(key)
      if (!cur || cur.human_mode !== 0 || cur.epoch !== expectedEpoch) {
        return false
      }
      if (sessionId) {
        this.sql
          .prepare(
            `UPDATE sessions
                SET session_id = ?,
                    resume_id = ?,
                    mode = 'bot_idle',
                    last_bot_reply_at = unixepoch('subsec')*1000,
                    updated_at = unixepoch('subsec')*1000
              WHERE key = ? AND human_mode = 0 AND epoch = ?`
          )
          .run(sessionId, sessionId, key, expectedEpoch)
      } else {
        this.sql
          .prepare(
            `UPDATE sessions
                SET mode = 'bot_idle',
                    updated_at = unixepoch('subsec')*1000
              WHERE key = ? AND human_mode = 0 AND epoch = ?`
          )
          .run(key, expectedEpoch)
      }
      return true
    })
  }

  /**
   * 主动补位专用写回:记录展示用 session_id 并刷新活跃时间以压制重复补位，
   * 但绝不覆写主链路 resume_id，防止含 __NO_ANSWER__ 指令的 transcript 污染后续正常 @ 对话。
   */
  setProactiveSessionId(key: string, sessionId: string): void {
    this.sql
      .prepare(
        `INSERT INTO sessions (key, session_id, updated_at)
         VALUES (?, ?, unixepoch('subsec')*1000)
         ON CONFLICT(key) DO UPDATE SET
           session_id = excluded.session_id,
           updated_at = excluded.updated_at`
      )
      .run(key, sessionId)
  }

  /**
   * 启动主链路回合:刷新 last_user_at 与 updated_at(压制主动补位抢答)，不动 last_bot_reply_at，
   * 将非人工会话标为 bot_processing，并返回当前 epoch 与是否处于人工模式。
   */
  beginTurn(key: string): { epoch: number; humanMode: boolean } {
    return this.sql.transaction(() => {
      this.sql
        .prepare(
          `INSERT INTO sessions (key, mode, last_user_at, updated_at)
           VALUES (?, 'bot_processing', unixepoch('subsec')*1000, unixepoch('subsec')*1000)
           ON CONFLICT(key) DO UPDATE SET
             mode = CASE WHEN human_mode = 1 THEN mode ELSE 'bot_processing' END,
             last_user_at = excluded.last_user_at,
             updated_at = excluded.updated_at`
        )
        .run(key)
      const row = this.sql
        .prepare<{ epoch: number; human_mode: number }>(
          "SELECT epoch, human_mode FROM sessions WHERE key = ?"
        )
        .get(key)!
      return { epoch: row.epoch ?? 0, humanMode: !!row.human_mode }
    })
  }

  // 仅刷活跃时间(兼容既有接口):不动 session_id / resume_id / last_bot_reply_at。
  touchSession(key: string): void {
    this.beginTurn(key)
  }

  // 仅清 resume_id → 下条消息开全新 SDK session;保留 session_id 供网页仍能查看历史。
  // 同时推进 prior_since 与并发纪元 epoch，令在途旧回合无法把旧 resume_id 写回。
  clearResumeId(key: string): void {
    this.sql
      .prepare(
        `INSERT INTO sessions (key, resume_id, last_bot_reply_at, prior_since, mode, epoch, updated_at)
         VALUES (?, NULL, NULL, unixepoch('subsec')*1000, 'bot_idle', 1, unixepoch('subsec')*1000)
         ON CONFLICT(key) DO UPDATE SET
           resume_id = NULL,
           last_bot_reply_at = NULL,
           prior_since = unixepoch('subsec')*1000,
           mode = CASE WHEN human_mode = 1 THEN mode ELSE 'bot_idle' END,
           epoch = epoch + 1,
           updated_at = unixepoch('subsec')*1000`
      )
      .run(key)
  }

  // 一键清所有会话的 resume_id → 每个会话下条消息各自开全新对话;session_id 保留,网页历史仍可查。
  // 返回受影响(此前仍有 resume_id)的会话数,供后台提示。
  // 同时推进全部行的 prior_since 纪元与并发 epoch。
  clearAllResumeIds(): number {
    return this.sql.transaction(() => {
      const info = this.sql
        .prepare(
          "UPDATE sessions SET resume_id = NULL, last_bot_reply_at = NULL, updated_at = unixepoch('subsec')*1000 WHERE resume_id IS NOT NULL"
        )
        .run()
      this.sql
        .prepare(
          `UPDATE sessions
              SET prior_since = unixepoch('subsec')*1000,
                  mode = CASE WHEN human_mode = 1 THEN mode ELSE 'bot_idle' END,
                  epoch = epoch + 1,
                  updated_at = unixepoch('subsec')*1000`
        )
        .run()
      return info.changes
    })
  }

  getSessionId(key: string): string | undefined {
    const row = this.sql
      .prepare<{ session_id: string | null }>(
        "SELECT session_id FROM sessions WHERE key = ?"
      )
      .get(key)
    return row?.session_id ?? undefined
  }

  // 该会话 prior 上下文上界:clearResumeId / 人工恢复后推进;未设则为 0(无过滤)
  priorSince(key: string): number {
    const row = this.sql
      .prepare<{ prior_since: number | null }>(
        "SELECT prior_since FROM sessions WHERE key = ?"
      )
      .get(key)
    return row?.prior_since ?? 0
  }

  // 续接指针:reset 后为空 → Agent 不 resume,开新会话。
  // maxIdleMs > 0 时按 MIN(COALESCE(last_bot_reply_at, updated_at), updated_at) 判定空闲过期:
  // 既保证入站 setLastQuestion/touchSession 刷新 updated_at 后不会掩盖真实上次回复时间，
  // 也兼容测试直接调小 updated_at 模拟历史空闲。
  getResumeId(key: string, maxIdleMs = 0): string | undefined {
    const row = this.sql
      .prepare<{ resume_id: string | null }>(
        `SELECT resume_id FROM sessions
         WHERE key = ?
           AND (? <= 0 OR MIN(COALESCE(last_bot_reply_at, updated_at), updated_at) >= unixepoch('subsec') * 1000 - ?)`
      )
      .get(key, maxIdleMs, maxIdleMs)
    return row?.resume_id ?? undefined
  }

  isHumanMode(key: string): boolean {
    const row = this.sql
      .prepare<{ human_mode: number }>(
        "SELECT human_mode FROM sessions WHERE key = ?"
      )
      .get(key)
    return !!row?.human_mode
  }

  /**
   * 切换人工接待状态并递增 epoch(打断在途自动回复)。
   * 退出人工模式(on=false)时同步清空转人工前的旧续接上下文并推进 prior_since，
   * 防止恢复后机器人仍续接失败会话。
   */
  setHumanMode(key: string, on: boolean): void {
    const now = Date.now()
    if (on) {
      this.sql
        .prepare(
          `INSERT INTO sessions (key, human_mode, human_since, last_admin_at, mode, epoch, updated_at)
           VALUES (?, 1, ?, NULL, 'handoff_waiting', 1, ?)
           ON CONFLICT(key) DO UPDATE SET
             human_mode = 1,
             human_since = excluded.human_since,
             last_admin_at = NULL,
             mode = 'handoff_waiting',
             epoch = epoch + 1,
             updated_at = excluded.updated_at`
        )
        .run(key, now, now)
    } else {
      this.sql
        .prepare(
          `INSERT INTO sessions (key, human_mode, human_since, last_admin_at, resume_id, last_bot_reply_at, prior_since, mode, epoch, updated_at)
           VALUES (?, 0, NULL, NULL, NULL, NULL, ?, 'bot_idle', 1, ?)
           ON CONFLICT(key) DO UPDATE SET
             human_mode = 0,
             human_since = NULL,
             last_admin_at = NULL,
             resume_id = NULL,
             last_bot_reply_at = NULL,
             prior_since = excluded.prior_since,
             mode = 'bot_idle',
             epoch = epoch + 1,
             updated_at = excluded.updated_at`
        )
        .run(key, now, now)
    }
  }

  /**
   * 群管在某群发言时刷新该群所有人工接待中会话的 last_admin_at 并切入 handoff_active，
   * 使真人持续接待期间超时窗口自动顺延，不会在 30 分钟整点被机器人强行插话打断。
   */
  recordAdminChatActivity(
    channel: string,
    chatId: string,
    now = Date.now()
  ): number {
    const prefix = `${channel}:${chatId}:`
    const legacyPrefix = channel === "qq" ? `${chatId}:` : null
    const info = legacyPrefix
      ? this.sql
          .prepare(
            `UPDATE sessions
                SET last_admin_at = ?,
                    mode = 'handoff_active'
              WHERE human_mode = 1
                AND (substr(key, 1, ?) = ? OR substr(key, 1, ?) = ?)`
          )
          .run(now, prefix.length, prefix, legacyPrefix.length, legacyPrefix)
      : this.sql
          .prepare(
            `UPDATE sessions
                SET last_admin_at = ?,
                    mode = 'handoff_active'
              WHERE human_mode = 1
                AND substr(key, 1, ?) = ?`
          )
          .run(now, prefix.length, prefix)
    return info.changes
  }

  setLastQuestion(key: string, question: string): void {
    const q = question.slice(0, 500)
    this.sql
      .prepare(
        `INSERT INTO sessions (key, last_question, last_user_at, updated_at)
         VALUES (?, ?, unixepoch('subsec')*1000, unixepoch('subsec')*1000)
         ON CONFLICT(key) DO UPDATE SET
           last_question = excluded.last_question,
           last_user_at = excluded.last_user_at,
           updated_at = excluded.updated_at`
      )
      .run(key, q)
  }

  // 单行取 last_question(handoff 热路径):替代 listSessions().find 全表拉行找一行
  lastQuestion(key: string): string | null {
    const row = this.sql
      .prepare<{ last_question: string | null }>(
        "SELECT last_question FROM sessions WHERE key = ?"
      )
      .get(key)
    return row?.last_question ?? null
  }

  // 超时扫描:human_mode=1 且最后一次人工活动(无管理员互动则取 human_since)早于 cutoff 的会话
  expiredHumanSessions(cutoffMs: number): string[] {
    const rows = this.sql
      .prepare<{ key: string }>(
        `SELECT key FROM sessions
          WHERE human_mode = 1
            AND human_since IS NOT NULL
            AND COALESCE(last_admin_at, human_since) < ?`
      )
      .all(cutoffMs)
    return rows.map((r) => r.key)
  }

  // 会话最后活动时间(主链路 @处理 / 兜底都会刷新)。主动兜底压制②用:
  // 该值 > 问题 ts → 该用户已被主链路处理或已兜底过 → 不重复插话。
  sessionUpdatedAt(key: string): number | undefined {
    const row = this.sql
      .prepare<{ updated_at: number }>(
        "SELECT updated_at FROM sessions WHERE key = ?"
      )
      .get(key)
    return row?.updated_at
  }

  countSessions(): number {
    const row = this.sql
      .prepare<{
        n: number
      }>("SELECT COUNT(*) AS n FROM sessions")
      .get()!
    return row.n
  }

  // human_mode=1 的会话数:overview / runtime.getStatus 轮询用,SQL 计数替代全表拉行过滤
  countHumanSessions(): number {
    const row = this.sql
      .prepare<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sessions WHERE human_mode = 1"
      )
      .get()!
    return row.n
  }

  listSessions(
    maxIdleMs = 5 * 60_000,
    now = Date.now(),
    // >0 时截断:会话表随(群,用户)只增不减,管理页虚拟滚动用不到全量历史
    limit = 0
  ): SessionSummary[] {
    const rows = this.sql
      .prepare<SessionRow>(
        `SELECT key, session_id, resume_id, human_mode, human_since, last_question,
                mode, epoch, last_user_at, last_bot_reply_at, last_admin_at, updated_at
           FROM sessions ORDER BY updated_at DESC LIMIT ?`
      )
      .all(limit > 0 ? limit : -1)
    return rows.map((r) => {
      const effectiveReplyAt = Math.min(
        r.last_bot_reply_at ?? r.updated_at,
        r.updated_at
      )
      return {
        key: r.key,
        sessionId: r.session_id,
        // 活跃表示仍可在空闲窗口内续接，按最近一次有效 AI 回复时间判定。
        active:
          r.resume_id !== null &&
          (maxIdleMs <= 0 || effectiveReplyAt >= now - maxIdleMs),
        mode: normalizeMode(r.mode, r.human_mode),
        epoch: r.epoch ?? 0,
        humanMode: !!r.human_mode,
        humanSince: r.human_since,
        lastAdminAt: r.last_admin_at ?? null,
        lastQuestion: r.last_question,
        updatedAt: r.updated_at,
      }
    })
  }
}
