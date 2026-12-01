import Database from "better-sqlite3"
import { tableColumns, tableExists } from "./helpers.ts"

/** v1 基线表(升级前源形态)。全新库也会先建这套再 migrateToV2。 */
export function createV1Tables(db: Database.Database, dim: number): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      key TEXT PRIMARY KEY,
      session_id TEXT,
      resume_id TEXT,
      human_mode INTEGER NOT NULL DEFAULT 0,
      human_since INTEGER,
      last_question TEXT,
      prior_since INTEGER,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE TABLE IF NOT EXISTS seen_messages (
      message_id INTEGER PRIMARY KEY,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_key TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE TABLE IF NOT EXISTS kb_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc TEXT NOT NULL,
      content TEXT NOT NULL,
      source TEXT
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS kb_vec USING vec0(
      chunk_id INTEGER PRIMARY KEY,
      embedding FLOAT[${dim}]
    );
    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE TABLE IF NOT EXISTS group_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      sender_role TEXT,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_gm_group_time ON group_messages(group_id, created_at);
    CREATE TABLE IF NOT EXISTS proactive_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_pr_time ON proactive_replies(created_at);
    CREATE TABLE IF NOT EXISTS reflect_compactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      before_count INTEGER NOT NULL,
      after_count INTEGER NOT NULL,
      before_json TEXT NOT NULL,
      after_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rc_ts ON reflect_compactions(ts);
    CREATE TABLE IF NOT EXISTS reflection_meta (
      chunk_id INTEGER PRIMARY KEY,
      group_id INTEGER,
      question TEXT,
      answer TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE TABLE IF NOT EXISTS resolution_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      session_key TEXT,
      group_id INTEGER,
      user_id INTEGER,
      detail TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_re_kind_time ON resolution_events(kind, created_at);
    CREATE TABLE IF NOT EXISTS usage_daily (
      day TEXT NOT NULL,
      site TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      cache_read INTEGER NOT NULL DEFAULT 0,
      cache_creation INTEGER NOT NULL DEFAULT 0,
      input INTEGER NOT NULL DEFAULT 0,
      output INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (day, site)
    );
    CREATE TABLE IF NOT EXISTS name_cache_groups_list (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      rows_json TEXT NOT NULL,
      exp INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS name_cache_group (
      group_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      exp INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS name_cache_user (
      user_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      exp INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS name_cache_members (
      group_id INTEGER PRIMARY KEY,
      rows_json TEXT NOT NULL,
      exp INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS question_topics (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      title      TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE TABLE IF NOT EXISTS question_occurrences (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_id   INTEGER NOT NULL,
      group_id   INTEGER NOT NULL,
      user_id    INTEGER NOT NULL,
      text       TEXT NOT NULL,
      msg_ts     INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_qo_topic ON question_occurrences(topic_id);
    CREATE INDEX IF NOT EXISTS idx_qo_ts ON question_occurrences(msg_ts);
  `)
}

/** v1 旧库补列 / 唯一索引(升 v2 前跑,保证拷贝源完整) */
export function applyV1Patches(db: Database.Database): void {
  try {
    db.exec("ALTER TABLE sessions ADD COLUMN resume_id TEXT")
    db.exec(
      "UPDATE sessions SET resume_id = session_id WHERE session_id IS NOT NULL"
    )
  } catch {
    /* 列已存在 */
  }
  try {
    db.exec("ALTER TABLE sessions ADD COLUMN last_question TEXT")
  } catch {
    /* 列已存在 */
  }
  try {
    db.exec("ALTER TABLE group_messages ADD COLUMN message_id INTEGER")
  } catch {
    /* 列已存在 */
  }
  // message_id 唯一化(v1):迁移前先清重复,v2 会换成 (channel, group_id, message_id)
  const hasGmMsgIdIdx = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_gm_message_id'"
    )
    .get()
  if (!hasGmMsgIdIdx && tableExists(db, "group_messages")) {
    const cols = tableColumns(db, "group_messages")
    // 仅旧 int 形态需要;已有 channel 列说明已是 v2
    if (!cols.has("channel")) {
      db.exec(`
        DELETE FROM group_messages
         WHERE message_id IS NOT NULL
           AND id NOT IN (
             SELECT MIN(id) FROM group_messages
              WHERE message_id IS NOT NULL GROUP BY message_id
           );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_gm_message_id ON group_messages(message_id);
      `)
    }
  }
  try {
    db.exec("ALTER TABLE proactive_replies ADD COLUMN quality TEXT")
  } catch {
    /* 列已存在 */
  }
  try {
    db.exec(
      "ALTER TABLE reflection_meta ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'"
    )
  } catch {
    /* 列已存在 */
  }
  try {
    db.exec(
      "UPDATE reflection_meta SET status = 'approved' WHERE status = 'pending'"
    )
    db.exec(`
      INSERT OR IGNORE INTO reflection_meta (chunk_id, group_id, question, answer, status)
      SELECT c.id, NULL, NULL, NULL, 'approved'
      FROM kb_chunks c
      WHERE c.doc = 'human-reflection'
        AND NOT EXISTS (SELECT 1 FROM reflection_meta m WHERE m.chunk_id = c.id)
    `)
  } catch {
    /* 表/列不存在等极端情况忽略 */
  }
}
