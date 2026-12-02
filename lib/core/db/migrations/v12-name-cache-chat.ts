import Database from "better-sqlite3"
import { tableExists } from "./helpers.ts"

const CREATE_NAME_CACHE_CHAT = `
  CREATE TABLE IF NOT EXISTS name_cache_chat (
    channel TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    name TEXT NOT NULL,
    exp INTEGER NOT NULL,
    PRIMARY KEY (channel, chat_id)
  )
`

/** v12 结构补齐:会话名按 channel + 文本 chat_id 存。不改业务数据。 */
export function repairVersion12(db: Database.Database): void {
  db.exec(CREATE_NAME_CACHE_CHAT)
}

/**
 * v12:群名缓存从 INTEGER group_id 迁到 (channel, chat_id)。
 * 旧 name_cache_group 保留:新写入仍双写,回滚旧程序能读;load 以新表为准。
 * 拷贝只在 up 做一次(INSERT OR IGNORE),repair 只建表。
 */
export function migrateToVersion12(db: Database.Database): void {
  repairVersion12(db)
  if (!tableExists(db, "name_cache_group")) return
  db.exec(`
    INSERT OR IGNORE INTO name_cache_chat (channel, chat_id, name, exp)
    SELECT CASE WHEN group_id < 0 THEN 'tg' ELSE 'qq' END,
           CAST(group_id AS TEXT),
           name,
           exp
    FROM name_cache_group
  `)
}
