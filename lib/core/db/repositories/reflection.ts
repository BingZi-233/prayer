import type { ReflectionRow, ReflectionSummaryRow } from "../rows.ts"
import type {
  ChatCursor,
  ReflectionEntry,
  ReflectionSummary,
  ReflectionStatus,
  ReflectionFilterStatus,
  ReviewState,
} from "../models.ts"
import type { SqliteContext } from "../context.ts"
import {
  mapReflectionRow,
  normalizeReflectionStatus,
} from "../reflection-mappers.ts"
import type { KnowledgeRepository } from "./knowledge.ts"
import type { ConfigRepository } from "./config.ts"

/** 反思来源、审核状态与替换审计记录；与知识库共享事务连接。 */
export class ReflectionRepository {
  static readonly MAX_SUMMARY_ROWS = 500

  constructor(
    private readonly sql: SqliteContext,
    private readonly config: ConfigRepository,
    private readonly knowledge: KnowledgeRepository
  ) {}

  // 反思游标(每 chat 独立,已处理到的时间戳),复用 config 表。
  groupReflectCursor(channel: string, chatId: string): number {
    return Number(
      this.config.getConfigRow(`reflect_cursor:${channel}:${chatId}`) ?? "0"
    )
  }

  setGroupReflectCursor(channel: string, chatId: string, ts: number): void {
    this.config.setConfigRow(`reflect_cursor:${channel}:${chatId}`, String(ts))
  }

  // 全局反思自动升格游标(上次升格评审完成时间戳)
  promoteAt(): number {
    return Number(this.config.getConfigRow("reflect_promote_at") ?? "0")
  }

  setPromoteAt(ts: number): void {
    this.config.setConfigRow("reflect_promote_at", String(ts))
  }

  // 每 chat 反思游标(config key = reflect_cursor:{channel}:{chatId})
  reflectCursors(): ChatCursor[] {
    const rows = this.sql
      .prepare<{ key: string; value: string }>(
        "SELECT key, value FROM config WHERE key LIKE 'reflect_cursor:%'"
      )
      .all()
    const out: { channel: string; chatId: string; cursor: number }[] = []
    for (const r of rows) {
      // reflect_cursor:{channel}:{chatId}
      const rest = r.key.slice("reflect_cursor:".length)
      const parts = rest.split(":")
      if (parts.length < 2) continue // 畸形/未迁移旧键忽略
      const channel = parts[0]
      const chatId = parts.slice(1).join(":")
      out.push({ channel, chatId, cursor: Number(r.value) })
    }
    return out
  }

  // 反思沉淀的知识条目(doc='human-reflection');source 见 parseReflectionSource。
  // 存量整理块 chatId=0,answer 保存切块前的完整 FAQ;旧条目可能无 meta。
  // 无 meta / 未知 status 视为 approved(存量旧条目);新反思落 pending,需人工审核
  reflectionEntries(): ReflectionEntry[] {
    const rows = this.sql
      .prepare<ReflectionRow>(
        `SELECT c.id, c.content, c.source, m.question, m.answer, COALESCE(m.status, 'approved') AS status,
                m.review_state, COALESCE(m.review_attempts, 0) AS review_attempts, m.review_note
         FROM kb_chunks c LEFT JOIN reflection_meta m ON m.chunk_id = c.id
         WHERE c.doc = 'human-reflection' ORDER BY c.id DESC`
      )
      .all()
    return rows.map(mapReflectionRow)
  }

  // 沉淀条目列表摘要(反思专页 3s 轮询):content/question/answer 在 SQL 内截断,
  // status 在 SQL 层过滤(不在截断后的结果里滤,否则老待审会被 limit 挤掉)。
  // 全文走 reflectionEntryDetail —— 全量全文曾把响应顶到 MB 级(曾因整理记录全文同款事故)。
  // contentLen 供前端判断是否截断(展开后拉全文)。
  reflectionEntrySummaries(
    contentCap = 300,
    sourceCap = 200,
    limit = ReflectionRepository.MAX_SUMMARY_ROWS,
    status?: ReflectionFilterStatus,
    offset = 0
  ): ReflectionSummary[] {
    const boundedLimit = Number.isFinite(limit)
      ? Math.max(
          0,
          Math.min(ReflectionRepository.MAX_SUMMARY_ROWS, Math.floor(limit))
        )
      : ReflectionRepository.MAX_SUMMARY_ROWS
    const boundedOffset =
      Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
    const rows = this.sql
      .prepare<ReflectionSummaryRow>(
        `SELECT c.id, substr(c.content, 1, ?) AS content, length(c.content) AS contentLen,
              c.source, substr(m.question, 1, ?) AS question, substr(m.answer, 1, ?) AS answer,
              COALESCE(m.status, 'approved') AS status,
              m.review_state, COALESCE(m.review_attempts, 0) AS review_attempts, m.review_note
         FROM kb_chunks c LEFT JOIN reflection_meta m ON m.chunk_id = c.id
         WHERE c.doc = 'human-reflection'
           AND (
             ? IS NULL OR
             CASE
               WHEN COALESCE(m.status, 'approved') = 'pending' THEN 'pending'
               WHEN COALESCE(m.status, 'approved') = 'rejected' THEN 'rejected'
               WHEN COALESCE(m.status, 'approved') = 'promoted' THEN 'promoted'
               WHEN COALESCE(m.status, 'approved') = 'approved'
                    AND m.review_state IN ('declined', 'failed', 'legacy') THEN 'history'
               ELSE 'approved'
             END = ?
           )
         ORDER BY c.id DESC LIMIT ? OFFSET ?`
      )
      .all(
        contentCap,
        sourceCap,
        sourceCap,
        status ?? null,
        status ?? null,
        boundedLimit,
        boundedOffset
      )
    return rows.map((r) => ({
      ...mapReflectionRow(r),
      contentLen: r.contentLen,
    }))
  }

  // 单条沉淀条目全文(前端展开时按需拉);不存在 → null
  reflectionEntryDetail(id: number): ReflectionEntry | null {
    const row = this.sql
      .prepare<ReflectionRow>(
        `SELECT c.id, c.content, c.source, m.question, m.answer, COALESCE(m.status, 'approved') AS status,
                m.review_state, COALESCE(m.review_attempts, 0) AS review_attempts, m.review_note
         FROM kb_chunks c LEFT JOIN reflection_meta m ON m.chunk_id = c.id
         WHERE c.id = ? AND c.doc = 'human-reflection'`
      )
      .get(id)
    return row ? mapReflectionRow(row) : null
  }

  // 沉淀条数(overview 每 3s 轮询):SQL 计数,不再全量物化条目全文
  countReflectionEntries(): number {
    const row = this.sql
      .prepare<{ n: number }>(
        "SELECT COUNT(*) AS n FROM kb_chunks WHERE doc = 'human-reflection'"
      )
      .get()!
    return row.n
  }

  // 各审核状态的反思条数(overview / 反思页头部显示待审积压);无 meta 视为 approved
  countReflectionsByStatus(): Record<ReflectionFilterStatus, number> {
    const out: Record<ReflectionFilterStatus, number> = {
      pending: 0,
      approved: 0,
      rejected: 0,
      promoted: 0,
      history: 0,
    }
    const rows = this.sql
      .prepare<{ status: string | null; n: number }>(
        `SELECT CASE
                  WHEN COALESCE(m.status, 'approved') = 'pending' THEN 'pending'
                  WHEN COALESCE(m.status, 'approved') = 'rejected' THEN 'rejected'
                  WHEN COALESCE(m.status, 'approved') = 'promoted' THEN 'promoted'
                  WHEN COALESCE(m.status, 'approved') = 'approved'
                   AND m.review_state IN ('declined', 'failed', 'legacy') THEN 'history'
                  ELSE 'approved'
                END AS status, COUNT(*) AS n
         FROM kb_chunks c LEFT JOIN reflection_meta m ON m.chunk_id = c.id
         WHERE c.doc = 'human-reflection' GROUP BY 1`
      )
      .all()
    for (const r of rows) {
      const status =
        r.status === "history" ? "history" : normalizeReflectionStatus(r.status)
      out[status] += r.n
    }
    return out
  }

  // 沉淀条目的 (id, source) 轻量清单:每 chat 沉淀计数等统计用,
  // 避免 reflectionEntries 的全文列被白白拉出(群活动页每 3s 轮询)
  reflectionSources(): { id: number; source: string | null }[] {
    return this.sql
      .prepare<{ id: number; source: string | null }>(
        "SELECT id, source FROM kb_chunks WHERE doc = 'human-reflection' ORDER BY id DESC"
      )
      .all()
  }

  // 反思条目原子入库:chunk + 向量 + meta(status=pending,待人工审核)同一事务。
  // meta 若在事务外补写,chunk 已可检索而 meta 未写(视为 approved)的窗口里,
  // 另一进程(cs 子进程)会检索到未审条目。
  insertReflectionEntry(
    doc: string,
    content: string,
    source: string,
    embedding: Float32Array,
    meta: { channel: string; chatId: string; question: string; answer: string }
  ): number {
    return this.sql.transaction(() => {
      const id = this.knowledge.insertKbChunk(doc, content, source)
      this.knowledge.insertKbVec(id, embedding)
      this.sql
        .prepare(
          "INSERT INTO reflection_meta (chunk_id, channel, group_id, question, answer, status) VALUES (?, ?, ?, ?, ?, 'pending')"
        )
        .run(id, meta.channel, meta.chatId, meta.question, meta.answer)
      return id
    })
  }

  // 测试造数据用:对已存在 chunk 补写 meta(默认 approved,即「已审核入库」);生产走 insertReflectionEntry
  insertReflectionMeta(
    chunkId: number,
    channel: string,
    chatId: string,
    question: string,
    answer: string,
    status: ReflectionStatus = "approved"
  ): void {
    this.sql
      .prepare(
        "INSERT OR REPLACE INTO reflection_meta (chunk_id, channel, group_id, question, answer, status) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(chunkId, channel, chatId, question, answer, status)
  }

  setReflectionStatus(chunkId: number, status: ReflectionStatus): boolean {
    // 无 meta 的压缩条目:补一行再更新
    const exists = this.sql
      .prepare("SELECT 1 FROM reflection_meta WHERE chunk_id = ?")
      .get(chunkId)
    if (!exists) {
      this.sql
        .prepare(
          "INSERT INTO reflection_meta (chunk_id, channel, group_id, question, answer, status) VALUES (?, 'qq', NULL, NULL, NULL, ?)"
        )
        .run(chunkId, status)
      return true
    }
    // 恢复入库(approved)= 重新评审:清空账本,legacy 除外(保持存量待处置)。
    // SQLite 的 SET 各表达式读的都是更新前的行值,三个 CASE 判断同一个旧 review_state。
    const info = this.sql
      .prepare(
        `UPDATE reflection_meta SET status = ?,
           review_state = CASE WHEN ? = 'approved' AND COALESCE(review_state, '') <> 'legacy'
             THEN NULL ELSE review_state END,
           review_attempts = CASE WHEN ? = 'approved' AND COALESCE(review_state, '') <> 'legacy'
             THEN 0 ELSE review_attempts END,
           review_note = CASE WHEN ? = 'approved' AND COALESCE(review_state, '') <> 'legacy'
             THEN NULL ELSE review_note END
         WHERE chunk_id = ?`
      )
      .run(status, status, status, status, chunkId)
    return info.changes > 0
  }

  /**
   * 原子批量审核。先在 BEGIN IMMEDIATE 内确认所有 id 仍是反思条目且处于
   * expectedStatus，再逐条复用单条状态清理逻辑；任何冲突都不提交部分结果。
   */
  setReflectionStatuses(
    chunkIds: readonly number[],
    status: ReflectionStatus,
    expectedStatus?: ReflectionStatus
  ): {
    updatedIds: number[]
    conflictIds: number[]
    missingIds: number[]
  } {
    const ids = [...new Set(chunkIds)]
    for (const id of ids) {
      if (!Number.isSafeInteger(id) || id < 1)
        throw new RangeError("反思条目 id 必须是正整数")
    }
    if (ids.length === 0)
      return { updatedIds: [], conflictIds: [], missingIds: [] }

    return this.sql.immediateTransaction(() => {
      const placeholders = ids.map(() => "?").join(",")
      const rows = this.sql
        .prepare<{ id: number; status: string }>(
          `SELECT c.id, COALESCE(m.status, 'approved') AS status
           FROM kb_chunks c LEFT JOIN reflection_meta m ON m.chunk_id = c.id
           WHERE c.doc = 'human-reflection' AND c.id IN (${placeholders})`
        )
        .all(...ids)
      const byId = new Map(rows.map((row) => [row.id, row]))
      const missingIds = ids.filter((id) => !byId.has(id))
      const conflictIds = expectedStatus
        ? ids.filter((id) => {
            const row = byId.get(id)
            return (
              row != null &&
              normalizeReflectionStatus(row.status) !== expectedStatus
            )
          })
        : []
      if (missingIds.length || conflictIds.length)
        return { updatedIds: [], conflictIds, missingIds }

      for (const id of ids) {
        if (!this.setReflectionStatus(id, status))
          throw new Error(`反思条目 ${id} 更新失败`)
      }
      return { updatedIds: ids, conflictIds: [], missingIds: [] }
    })
  }

  // 评审结论/状态。无 meta 行(chunk 已不存在或历史脏数据)时静默不写,不补孤儿行。
  setReviewState(
    chunkId: number,
    state: ReviewState | null,
    note: string | null = null
  ): void {
    this.sql
      .prepare(
        "UPDATE reflection_meta SET review_state = ?, review_note = ? WHERE chunk_id = ?"
      )
      .run(state, note, chunkId)
  }

  // 升格失败记账:counted=false 只写 note(基础设施故障/并发);counted=true 计次,
  // 累计达到 maxAttempts 转 failed。无 meta 行时静默不写。
  recordPromoteFailure(
    chunkId: number,
    note: string,
    counted: boolean,
    maxAttempts: number
  ): void {
    const inc = counted ? 1 : 0
    this.sql
      .prepare(
        `UPDATE reflection_meta
         SET review_note = ?,
             review_attempts = review_attempts + ?,
             review_state = CASE
               WHEN ? > 0 AND review_attempts + ? >= ? THEN 'failed'
               ELSE review_state END
         WHERE chunk_id = ?`
      )
      .run(note, inc, inc, inc, maxAttempts, chunkId)
  }

  // 升格为正式文档:标 promoted;写文件+向量入库由 applyPromote / API 处理
  promoteReflection(chunkId: number): {
    ok: boolean
    content?: string
    status?: ReflectionStatus
  } {
    const row = this.sql
      .prepare<{ content: string }>(
        "SELECT content FROM kb_chunks WHERE id = ? AND doc = 'human-reflection'"
      )
      .get(chunkId)
    if (!row) return { ok: false }
    const meta = this.sql
      .prepare<{ status: string }>(
        "SELECT status FROM reflection_meta WHERE chunk_id = ?"
      )
      .get(chunkId)
    const status = normalizeReflectionStatus(meta?.status)
    if (status === "rejected" || status === "pending") return { ok: false }
    return { ok: true, content: row.content, status }
  }

  // 整体替换反思库(通用的快照内整体替换,生产无调用,测试用于造数据):单事务只删“快照内”的 human-reflection 条目(按 id,不按 doc),
  // 再插入替换结果 —— 避免删掉 await 期间 poller 并发新增的条目。
  // source 统一 human-reflection:qq:0:{ts}(chatId 0 = 全局归属)。
  // reflect_compactions 不再有生产写入,仅保留表与历史审计:before_json/after_json 是任意 JSON 数组,
  // before_count/after_count 为数组长度。旧整理记录是字符串数组;历史拆分写对象数组
  // (before = 旧块 [{id, content, faq?}],首元素带组完整 FAQ;after = [{text, answer}])。
  // BEGIN IMMEDIATE:校验与删除/插入之间不会被其它连接插入写。
  replaceReflectionEntries(
    oldIds: number[],
    entries: { content: string; embedding: Float32Array; faq?: string }[],
    sourceTs: number,
    beforeContents: readonly unknown[] = [],
    afterContents: readonly unknown[] = [],
    opts: {
      /**
       * 乐观校验:LLM 在事务外运行,期间旧块可能被人工驳回/升格/删除;
       * 任一旧块不存在或状态不符即拒绝替换(返回 false)。
       */
      expectedStatus?: ReflectionStatus
      /** 新块 meta 的 review_state(旧拆分产物传 legacy);指定时无 faq 也写 meta */
      reviewState?: ReviewState
      /** 事务内追加校验(同步);返回 false 则拒绝替换 */
      precondition?: () => boolean
    } = {}
  ): boolean {
    const { expectedStatus, reviewState, precondition } = opts
    return this.sql.immediateTransaction(() => {
      if (precondition && !precondition()) return false
      if (oldIds.length) {
        const ph = oldIds.map(() => "?").join(",")
        if (expectedStatus) {
          const row = this.sql
            .prepare<{ n: number }>(
              `SELECT COUNT(*) AS n
               FROM kb_chunks c
               LEFT JOIN reflection_meta m ON m.chunk_id = c.id
               WHERE c.doc = 'human-reflection'
                 AND c.id IN (${ph})
                 AND COALESCE(m.status, 'approved') = ?`
            )
            .get(...oldIds, expectedStatus)
          if (!row || row.n !== oldIds.length) return false
        }
        this.sql
          .prepare(`DELETE FROM kb_vec WHERE chunk_id IN (${ph})`)
          .run(...oldIds)
        this.sql
          .prepare(`DELETE FROM kb_chunks WHERE id IN (${ph})`)
          .run(...oldIds)
        // 删被替换 chunk 的来源 meta,避免孤儿。
        this.sql
          .prepare(`DELETE FROM reflection_meta WHERE chunk_id IN (${ph})`)
          .run(...oldIds)
      }
      for (const e of entries) {
        const id = this.knowledge.insertKbChunk(
          "human-reflection",
          e.content,
          `human-reflection:qq:0:${sourceTs}`
        )
        this.knowledge.insertKbVec(id, e.embedding)
        if (e.faq || reviewState) {
          // answer 保存该块的来源原文(拆分产物为逐字摘录),供升格核验来源。
          this.sql
            .prepare(
              "INSERT INTO reflection_meta (chunk_id, channel, group_id, question, answer, status, review_state) VALUES (?, 'qq', '0', NULL, ?, 'approved', ?)"
            )
            .run(id, e.faq || null, reviewState ?? null)
        }
      }
      this.sql
        .prepare(
          "INSERT INTO reflect_compactions (ts, before_count, after_count, before_json, after_json) VALUES (?, ?, ?, ?, ?)"
        )
        .run(
          sourceTs,
          beforeContents.length,
          afterContents.length,
          JSON.stringify(beforeContents),
          JSON.stringify(afterContents)
        )
      return true
    })
  }
}
