import Database from "better-sqlite3"
import { tableColumns, tableExists } from "./helpers.ts"

const SESSION_STATE_COLUMNS = [
  ["mode", "mode TEXT NOT NULL DEFAULT 'bot_idle'"],
  ["epoch", "epoch INTEGER NOT NULL DEFAULT 0"],
  ["last_user_at", "last_user_at INTEGER"],
  ["last_bot_reply_at", "last_bot_reply_at INTEGER"],
  ["last_admin_at", "last_admin_at INTEGER"],
] as const

/**
 * v13 结构补齐:
 * 1. sessions 补齐显式状态列 mode、并发纪元锁 epoch，以及解耦的时间戳
 *    (last_user_at / last_bot_reply_at / last_admin_at)，根治 updated_at 职责混用
 *    导致 resumeTtlMs 过期失效与并发重置/转人工抢答问题。
 * 2. outbox_messages 补齐 dead_at 死信标记列，终结超限永久失败消息的无限重试。
 */
export function repairVersion13(db: Database.Database): void {
  if (tableExists(db, "sessions")) {
    const cols = tableColumns(db, "sessions")
    for (const [name, ddl] of SESSION_STATE_COLUMNS) {
      if (!cols.has(name)) {
        db.exec(`ALTER TABLE sessions ADD COLUMN ${ddl}`)
      }
    }
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_sessions_mode_updated ON sessions(mode, updated_at)"
    )
  }

  if (tableExists(db, "outbox_messages")) {
    const cols = tableColumns(db, "outbox_messages")
    if (!cols.has("dead_at")) {
      db.exec("ALTER TABLE outbox_messages ADD COLUMN dead_at INTEGER")
    }
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_outbox_dead_at ON outbox_messages(dead_at) WHERE dead_at IS NOT NULL"
    )
  }
}

/**
 * v13 首次升级:补齐结构后按既有 human_mode / resume_id / updated_at 平滑回填历史行。
 */
export function migrateToVersion13(db: Database.Database): void {
  repairVersion13(db)
  if (tableExists(db, "sessions")) {
    db.exec(`
      UPDATE sessions
         SET mode = CASE WHEN human_mode = 1 THEN 'handoff_waiting' ELSE 'bot_idle' END
       WHERE mode = 'bot_idle' AND human_mode = 1;
      UPDATE sessions
         SET last_bot_reply_at = updated_at
       WHERE resume_id IS NOT NULL AND last_bot_reply_at IS NULL;
      UPDATE sessions
         SET last_user_at = updated_at
       WHERE last_user_at IS NULL;
    `)
  }
}
