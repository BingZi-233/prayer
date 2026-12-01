import type Database from "better-sqlite3"
import type { Repo } from "@/lib/core/db/repo"
import type { ReflectionStatus, ReviewState } from "@/lib/core/db/models"

/** 测试造数据:Repo 的 db 是 private,运行时仍可取到同一连接。 */
export function repoDb(repo: Repo): Database.Database {
  return (repo as unknown as { db: Database.Database }).db
}

/** 对已存在 chunk 补写 meta(默认 approved)。生产走 insertReflectionEntry。 */
export function insertReflectionMeta(
  repo: Repo,
  chunkId: number,
  channel: string,
  chatId: string,
  question: string,
  answer: string,
  status: ReflectionStatus = "approved"
): void {
  repoDb(repo)
    .prepare(
      "INSERT OR REPLACE INTO reflection_meta (chunk_id, channel, group_id, question, answer, status) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(chunkId, channel, chatId, question, answer, status)
}

/**
 * 快照内整体替换反思条目。生产无调用,仅测试造数据。
 * BEGIN IMMEDIATE:校验与删除/插入之间不会被其它连接插入写。
 */
export function replaceReflectionEntries(
  repo: Repo,
  oldIds: number[],
  entries: { content: string; embedding: Float32Array; faq?: string }[],
  sourceTs: number,
  beforeContents: readonly unknown[] = [],
  afterContents: readonly unknown[] = [],
  opts: {
    expectedStatus?: ReflectionStatus
    reviewState?: ReviewState
    precondition?: () => boolean
  } = {}
): boolean {
  const db = repoDb(repo)
  const { expectedStatus, reviewState, precondition } = opts
  return db
    .transaction(() => {
      if (precondition && !precondition()) return false
      if (oldIds.length) {
        const ph = oldIds.map(() => "?").join(",")
        if (expectedStatus) {
          const row = db
            .prepare(
              `SELECT COUNT(*) AS n
             FROM kb_chunks c
             LEFT JOIN reflection_meta m ON m.chunk_id = c.id
             WHERE c.doc = 'human-reflection'
               AND c.id IN (${ph})
               AND COALESCE(m.status, 'approved') = ?`
            )
            .get(...oldIds, expectedStatus) as { n: number } | undefined
          if (!row || row.n !== oldIds.length) return false
        }
        db.prepare(`DELETE FROM kb_vec WHERE chunk_id IN (${ph})`).run(
          ...oldIds
        )
        db.prepare(`DELETE FROM kb_chunks WHERE id IN (${ph})`).run(...oldIds)
        db.prepare(`DELETE FROM reflection_meta WHERE chunk_id IN (${ph})`).run(
          ...oldIds
        )
      }
      for (const e of entries) {
        const id = repo.knowledge.insertKbChunk(
          "human-reflection",
          e.content,
          `human-reflection:qq:0:${sourceTs}`
        )
        repo.knowledge.insertKbVec(id, e.embedding)
        if (e.faq || reviewState) {
          db.prepare(
            "INSERT INTO reflection_meta (chunk_id, channel, group_id, question, answer, status, review_state) VALUES (?, 'qq', '0', NULL, ?, 'approved', ?)"
          ).run(id, e.faq || null, reviewState ?? null)
        }
      }
      db.prepare(
        "INSERT INTO reflect_compactions (ts, before_count, after_count, before_json, after_json) VALUES (?, ?, ?, ?, ?)"
      ).run(
        sourceTs,
        beforeContents.length,
        afterContents.length,
        JSON.stringify(beforeContents),
        JSON.stringify(afterContents)
      )
      return true
    })
    .immediate()
}
