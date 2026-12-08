import type { ActionSend } from "../../chat/events.ts"
import type { OutboundStore, OutboxRecord } from "../../chat/outbox.ts"
import { redactDiagnostic } from "../../log-context.ts"
import type { SqliteContext } from "../context.ts"

/** 单条出站消息最大重试次数：超过后自动转入死信(dead_at IS NOT NULL)，停止无限重试刷屏。 */
export const OUTBOX_MAX_ATTEMPTS = 8

type OutboxDbRow = {
  id: number
  delivery_key: string
  action_json: string
  status: OutboxRecord["status"]
  attempts: number
  next_attempt_at: number
  lease_until: number | null
  claim_token: string | null
  last_error: string | null
  dead_at?: number | null
}

export class OutboxRepository implements OutboundStore {
  constructor(private readonly sql: SqliteContext) {}
  private row(r: OutboxDbRow): OutboxRecord {
    if (!r.claim_token) throw new Error(`outbox row ${r.id} is not leased`)
    return {
      id: r.id,
      deliveryKey: r.delivery_key,
      action: JSON.parse(r.action_json) as ActionSend,
      status: r.status,
      attempts: r.attempts,
      nextAttemptAt: r.next_attempt_at,
      leaseUntil: r.lease_until,
      claimToken: r.claim_token,
      lastError:
        r.last_error == null ? r.last_error : redactDiagnostic(r.last_error),
      deadAt: r.dead_at ?? null,
    }
  }
  enqueueAndClaim(action: ActionSend, now: number): OutboxRecord | null {
    const key = action.deliveryKey
    if (!key) return null
    return this.sql.transaction(() => {
      this.sql
        .prepare(
          `INSERT OR IGNORE INTO outbox_messages(delivery_key,resolution_key,action_json,status,attempts,next_attempt_at) VALUES(?,?,?,?,0,?)`
        )
        .run(
          key,
          action.resolutionKey ?? null,
          JSON.stringify(action),
          "pending",
          now
        )
      const token = `${now}:${Math.random()}`
      const info = this.sql
        .prepare(
          `UPDATE outbox_messages
              SET status='sending', attempts=attempts+1, lease_until=?, claim_token=?
            WHERE delivery_key=?
              AND dead_at IS NULL
              AND (status='pending' OR (status='failed' AND next_attempt_at<=?) OR (status='sending' AND (lease_until IS NULL OR lease_until<=?)))`
        )
        .run(now + 30000, token, key, now, now)
      if (!info.changes) return null
      const row = this.sql
        .prepare<OutboxDbRow>(
          `SELECT * FROM outbox_messages WHERE delivery_key=?`
        )
        .get(key)
      if (!row) return null
      return this.row(row)
    })
  }
  claimDue(limit: number, now: number): OutboxRecord[] {
    return this.sql.transaction(() => {
      const rows = this.sql
        .prepare(
          `SELECT id FROM outbox_messages
            WHERE dead_at IS NULL
              AND (status='pending' OR (status='failed' AND next_attempt_at<=?) OR (status='sending' AND (lease_until IS NULL OR lease_until<=?)))
            ORDER BY id LIMIT ?`
        )
        .all(now, now, limit) as { id: number }[]
      const out: OutboxRecord[] = []
      for (const r of rows) {
        const token = `${now}:${Math.random()}`
        const u = this.sql
          .prepare(
            `UPDATE outbox_messages
                SET status='sending', attempts=attempts+1, lease_until=?, claim_token=?
              WHERE id=?
                AND dead_at IS NULL
                AND (status='pending' OR (status='failed' AND next_attempt_at<=?) OR (status='sending' AND (lease_until IS NULL OR lease_until<=?)))`
          )
          .run(now + 30000, token, r.id, now, now)
        if (u.changes) {
          const row = this.sql
            .prepare<OutboxDbRow>(`SELECT * FROM outbox_messages WHERE id=?`)
            .get(r.id)
          if (row) out.push(this.row(row))
        }
      }
      return out
    })
  }
  markSent(id: number, now: number, claimToken: string): boolean {
    return (
      this.sql
        .prepare(
          `UPDATE outbox_messages SET status='sent', sent_at=?, dead_at=NULL, lease_until=NULL, claim_token=NULL WHERE id=? AND status='sending' AND claim_token=?`
        )
        .run(now, id, claimToken).changes > 0
    )
  }
  markFailed(
    id: number,
    error: string,
    nextAttemptAt: number,
    claimToken: string,
    opts?: { deadAt?: number }
  ): boolean {
    const deadAt = opts?.deadAt ?? null
    return (
      this.sql
        .prepare(
          `UPDATE outbox_messages
              SET status='failed',
                  last_error=?,
                  next_attempt_at=?,
                  dead_at=CASE WHEN ? IS NOT NULL THEN ? WHEN attempts >= ? THEN ? ELSE dead_at END,
                  lease_until=NULL,
                  claim_token=NULL
            WHERE id=? AND status='sending' AND claim_token=?`
        )
        .run(
          redactDiagnostic(error),
          nextAttemptAt,
          deadAt,
          deadAt,
          OUTBOX_MAX_ATTEMPTS,
          nextAttemptAt,
          id,
          claimToken
        ).changes > 0
    )
  }
  sentChunkCount(resolutionKey: string): number {
    return this.sql
      .prepare<{ n: number }>(
        `SELECT COUNT(*) n FROM outbox_messages WHERE resolution_key=? AND status='sent'`
      )
      .get(resolutionKey)!.n
  }

  deadCount(): number {
    return this.sql
      .prepare<{ n: number }>(
        "SELECT COUNT(*) AS n FROM outbox_messages WHERE status = 'failed' AND dead_at IS NOT NULL"
      )
      .get()!.n
  }

  pruneOutboxMessages(sentCutoffMs: number, deadCutoffMs: number): number {
    const info = this.sql
      .prepare(
        `DELETE FROM outbox_messages
          WHERE (status = 'sent' AND sent_at IS NOT NULL AND sent_at < ?)
             OR (status = 'failed' AND dead_at IS NOT NULL AND dead_at < ?)`
      )
      .run(sentCutoffMs, deadCutoffMs)
    return info.changes
  }

  /** 当前投递队列分布，供健康/运营看板发现积压与失败。 */
  statusCounts(): Record<OutboxRecord["status"], number> {
    const out: Record<OutboxRecord["status"], number> = {
      pending: 0,
      sending: 0,
      sent: 0,
      failed: 0,
    }
    const rows = this.sql
      .prepare<{ status: OutboxRecord["status"]; n: number }>(
        "SELECT status, COUNT(*) AS n FROM outbox_messages GROUP BY status"
      )
      .all()
    for (const row of rows) {
      if (row.status in out) out[row.status] = row.n
    }
    return out
  }
}
