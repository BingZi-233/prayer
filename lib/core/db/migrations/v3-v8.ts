import Database from "better-sqlite3"
import { tableColumns, tableExists } from "./helpers.ts"

/**
 * v5: 工具调用日表。
 * runs = 出现过该工具的 run 数(每 run 每工具最多 +1),calls = 总调用次数。
 * tool='__run__' 是总 run 数特殊行(覆盖率分母);
 * '__kb_prefetch__' / '__kb_grounded__' 是伪工具行(见 lib/model/stats/tool.ts)。
 */
function ensureToolStatsDaily(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_stats_daily (
      day   TEXT NOT NULL,
      site  TEXT NOT NULL,
      tool  TEXT NOT NULL,
      runs  INTEGER NOT NULL DEFAULT 0,
      calls INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, site, tool)
    );
  `)
}

/**
 * v6: 读侧性能索引(只加索引,不动表结构与数据)。
 * 管理页 3~4s 轮询的监控查询此前全走全表扫,数据增长后线性恶化并阻塞
 * better-sqlite3 同步连接(拖慢共用连接的 API 与 agent 写入):
 * - resolution_events(created_at):overview 每 3s resolutionCounts 按时间窗
 *   GROUP BY;原只有 (kind,created_at),单独按 created_at 无法 seek
 * - group_messages(created_at):prune 的 DELETE 与反思侧 DISTINCT 按
 *   created_at 过滤;原索引首列都是 channel
 * - kb_chunks(doc,id):沉淀条目读取/计数按 doc='human-reflection' 过滤,
 *   kb_chunks 原本只有主键
 * - proactive_replies(channel,group_id,created_at):proactiveGroupCounts
 *   按群聚合,原只有 created_at 单列
 */
function ensurePerfIndexes(db: Database.Database): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_re_created_at ON resolution_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_gm_created_at ON group_messages(created_at);
    CREATE INDEX IF NOT EXISTS idx_kb_doc ON kb_chunks(doc, id);
    CREATE INDEX IF NOT EXISTS idx_pr_chat_time ON proactive_replies(channel, group_id, created_at);
  `)
}

/**
 * v6: question_topics.title 唯一化。
 * 此前同名查重是 SELECT-then-INSERT,并发下可产生同名主题且查重全表扫;
 * 改唯一索引 + INSERT..ON CONFLICT 后一条语句原子完成。
 * 建唯一索引前先把存量同名主题并重:保留最小 id,occurrences 重指向。
 */
export function ensureQuestionTopicUnique(db: Database.Database): void {
  if (!tableExists(db, "question_topics")) return
  const dupTitles = db
    .prepare(
      "SELECT title FROM question_topics GROUP BY title HAVING COUNT(*) > 1"
    )
    .all() as { title: string }[]
  if (dupTitles.length > 0) {
    db.transaction(() => {
      // occurrences 只重指向指向重复主题的行;孤儿(topic_id 无对应主题)保持原样
      db.exec(`
        UPDATE question_occurrences SET topic_id = (
          SELECT MIN(keep.id) FROM question_topics keep
          WHERE keep.title = (
            SELECT dup.title FROM question_topics dup
            WHERE dup.id = question_occurrences.topic_id
          )
        )
        WHERE topic_id IN (
          SELECT id FROM question_topics
          WHERE id NOT IN (SELECT MIN(id) FROM question_topics GROUP BY title)
        );
        DELETE FROM question_topics
        WHERE id NOT IN (SELECT MIN(id) FROM question_topics GROUP BY title);
      `)
    })()
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_qt_title ON question_topics(title)"
  )
}

/**
 * v7: seen_messages 按 created_at 的 prune 需要 seek 索引(此前只有主键)。
 * 该表每条入站消息一行、永不清理,是库体积的主要构成之一。
 */
function ensureSeenMessagesCreatedIndex(db: Database.Database): void {
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_seen_created ON seen_messages(created_at)"
  )
}

/** v4: group_messages 补 mentioned_bot 列(已存在则跳过) */
function ensureGmMentionedBot(db: Database.Database): void {
  if (!tableExists(db, "group_messages")) return
  if (!tableColumns(db, "group_messages").has("mentioned_bot")) {
    db.exec(
      "ALTER TABLE group_messages ADD COLUMN mentioned_bot INTEGER NOT NULL DEFAULT 0"
    )
  }
}

/** v3: sessions 补 prior_since 列(已存在则跳过) */
function ensureSessionsPriorSince(db: Database.Database): void {
  if (!tableExists(db, "sessions")) return
  if (!tableColumns(db, "sessions").has("prior_since")) {
    db.exec("ALTER TABLE sessions ADD COLUMN prior_since INTEGER")
  }
}

/** v3: group_messages 用户 lookback 复合索引 */
function ensureGmUserTimeIndex(db: Database.Database): void {
  if (!tableExists(db, "group_messages")) return
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_gm_channel_group_user_time
      ON group_messages(channel, group_id, user_id, created_at, id)
  `)
}

/** v3：会话纪元列与用户消息时间窗索引。 */
export function migrateToVersion3(db: Database.Database): void {
  ensureSessionsPriorSince(db)
  ensureGmUserTimeIndex(db)
}

/** v4：记录消息是否明确提及机器人。 */
export function migrateToVersion4(db: Database.Database): void {
  ensureGmMentionedBot(db)
}

/** v5：新增按工具聚合的每日调用统计。 */
export function migrateToVersion5(db: Database.Database): void {
  ensureToolStatsDaily(db)
}

/** v6：补充读侧索引并合并同名主题。 */
export function migrateToVersion6(db: Database.Database): void {
  ensurePerfIndexes(db)
  ensureQuestionTopicUnique(db)
}

/** v7：为入站消息清理任务增加时间索引。 */
export function migrateToVersion7(db: Database.Database): void {
  ensureSeenMessagesCreatedIndex(db)
}

/** v8：热点读取路径索引。 */
function ensureHotReadIndexes(db: Database.Database): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_qt_updated_at ON question_topics(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_human_since ON sessions(human_mode, human_since);
    CREATE INDEX IF NOT EXISTS idx_tickets_status_created ON tickets(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_qo_topic_msg_ts ON question_occurrences(topic_id, msg_ts DESC);
  `)
}

export function migrateToVersion8(db: Database.Database): void {
  ensureHotReadIndexes(db)
}
