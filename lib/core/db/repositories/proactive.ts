import type { ProactiveReplyRow } from "../rows.ts"
import type { ProactiveReply, ChatActivity } from "../models.ts"
import type { SqliteContext } from "../context.ts"
import type { ConfigRepository } from "./config.ts"

/** 主动回复留痕、质量标记与扫描进度。 */
export class ProactiveRepository {
  constructor(
    private readonly sql: SqliteContext,
    private readonly config: ConfigRepository
  ) {}

  // proactive_replies:主动回复历史页(近期插话列表/按群计数)。窗口外计数随之收敛,
  // 该页是「近期活跃」视角,老数据无消费方
  pruneProactiveReplies(beforeTs: number): void {
    this.sql
      .prepare("DELETE FROM proactive_replies WHERE created_at < ?")
      .run(beforeTs)
  }

  // 主动兜底游标(每 chat 独立,已扫描到的时间戳),复用 config 表
  groupProactiveCursor(channel: string, chatId: string): number {
    return Number(
      this.config.getConfigRow(`proactive_cursor:${channel}:${chatId}`) ?? "0"
    )
  }

  setGroupProactiveCursor(channel: string, chatId: string, ts: number): void {
    this.config.setConfigRow(
      `proactive_cursor:${channel}:${chatId}`,
      String(ts)
    )
  }

  // 主动回复命中留痕:每次真正主动补位一句就记一行,供监控页看历史/次数。
  insertProactiveReply(
    channel: string,
    chatId: string,
    userId: string,
    question: string,
    answer: string,
    opts: {
      deliveryKey?: string
      deliveryStatus?: string
      deliveryExpected?: number
    } = {}
  ): number {
    const info = this.sql
      .prepare(
        "INSERT OR IGNORE INTO proactive_replies (channel, group_id, user_id, question, answer, delivery_key, delivery_status, delivery_expected) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        channel,
        chatId,
        userId,
        question,
        answer,
        opts.deliveryKey ?? null,
        opts.deliveryStatus ?? "sent",
        opts.deliveryExpected ?? null
      )
    return Number(info.lastInsertRowid)
  }

  /**
   * 回放/统计用:按 id 升序取全部历史问题(只读)。
   * 带 id 是因为回放的抽样按 `md5(seed:id)` 排序决定样本,需要稳定标识 ——
   * 只用问题文本抽样会在库增长时整体错位(跨轮报告不再可比)。
   * 不过滤长度:取数口径(过滤条件)由调用方决定并记录,避免这里硬编码一个
   * 消费方看不见的筛选,让样本集无法在报告里复现。
   */
  listQuestions(): { id: number; question: string }[] {
    return this.sql
      .prepare<{ id: number; question: string }>(
        "select id, question from proactive_replies order by id"
      )
      .all()
  }

  setProactiveQuality(id: number, quality: "ok" | "bad"): boolean {
    const info = this.sql
      .prepare("UPDATE proactive_replies SET quality = ? WHERE id = ?")
      .run(quality, id)
    return info.changes > 0
  }

  /**
   * 这个群在窗口内客服已经说过的话（含尚未标成 sent 的主动回复）。
   * 失败的不取：用户没看见。升序返回，方便按时间嵌进线程。
   */
  recentBotReplies(
    channel: string,
    chatId: string,
    sinceTs: number,
    untilTs: number,
    limit: number
  ): { text: string; createdAt: number }[] {
    if (limit <= 0) return []
    const rows = this.sql
      .prepare<{ answer: string; created_at: number }>(
        `SELECT answer, created_at FROM proactive_replies
         WHERE channel = ? AND group_id = ?
           AND created_at > ? AND created_at <= ?
           AND delivery_status IN ('sent', 'pending')
           AND length(trim(answer)) > 0
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(channel, chatId, sinceTs, untilTs, limit)
    return rows
      .map((r) => ({ text: r.answer, createdAt: r.created_at }))
      .reverse()
  }

  // 最近主动回复(降序),监控页插话列表用
  proactiveReplies(limit: number): ProactiveReply[] {
    const rows = this.sql
      .prepare<ProactiveReplyRow>(
        "SELECT id, channel, group_id, user_id, question, answer, quality, created_at FROM proactive_replies ORDER BY id DESC LIMIT ?"
      )
      .all(limit)
    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      chatId: r.group_id,
      userId: r.user_id,
      question: r.question,
      answer: r.answer,
      quality: r.quality === "ok" || r.quality === "bad" ? r.quality : null,
      ts: r.created_at,
    }))
  }

  // 每 chat 主动回复数 + 最近一条时间,监控页每群行用
  proactiveGroupCounts(): ChatActivity[] {
    return this.sql
      .prepare<{
        channel: string
        chatId: string
        count: number
        lastTs: number
      }>(
        `SELECT channel AS channel, group_id AS chatId, COUNT(*) AS count, MAX(created_at) AS lastTs
         FROM proactive_replies WHERE delivery_status = 'sent' GROUP BY channel, group_id`
      )
      .all()
  }

  // 主动回复总数
  proactiveTotalCount(): number {
    return this.sql
      .prepare<{
        n: number
      }>(
        "SELECT COUNT(*) n FROM proactive_replies WHERE delivery_status = 'sent'"
      )
      .get()!.n
  }

  proactiveBadCount(sinceTs?: number): number {
    if (sinceTs != null) {
      return this.sql
        .prepare<{ n: number }>(
          "SELECT COUNT(*) n FROM proactive_replies WHERE quality = 'bad' AND delivery_status = 'sent' AND created_at >= ?"
        )
        .get(sinceTs)!.n
    }
    return this.sql
      .prepare<{ n: number }>(
        "SELECT COUNT(*) n FROM proactive_replies WHERE quality = 'bad' AND delivery_status = 'sent'"
      )
      .get()!.n
  }
}
