import Database from "better-sqlite3"
import * as sqliteVec from "sqlite-vec"
import { afterEach, describe, expect, it } from "vitest"
import {
  CURRENT_SCHEMA_VERSION,
  migrateDatabase,
  readUserVersion,
} from "@/lib/core/db/migrations/index"
import { repairVersion12 } from "@/lib/core/db/migrations/v12-name-cache-chat"

const opened: Database.Database[] = []

function createDb(): Database.Database {
  const db = new Database(":memory:")
  sqliteVec.load(db)
  opened.push(db)
  return db
}

afterEach(() => {
  for (const db of opened.splice(0)) db.close()
})

describe("迁移 v12:name_cache_chat", () => {
  it("v11 库升级时从 INTEGER 表按符号拷贝到 (channel, chat_id)", () => {
    const db = createDb()
    migrateDatabase(db, 3, 11)
    const exp = 9_000_000
    db.prepare(
      "INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)"
    ).run(42, "QQ群", exp)
    db.prepare(
      "INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)"
    ).run(-1002816910724, "TG群", exp)

    migrateDatabase(db, 3)
    expect(readUserVersion(db)).toBe(CURRENT_SCHEMA_VERSION)
    expect(
      db
        .prepare(
          "SELECT channel, chat_id, name FROM name_cache_chat ORDER BY channel"
        )
        .all()
    ).toEqual([
      { channel: "qq", chat_id: "42", name: "QQ群" },
      { channel: "tg", chat_id: "-1002816910724", name: "TG群" },
    ])
    // 旧表仍在,回滚可读
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM name_cache_group").get()
    ).toEqual({ n: 2 })
  })

  it("repair 只建表不重复拷贝", () => {
    const db = createDb()
    migrateDatabase(db, 3)
    db.prepare("DELETE FROM name_cache_chat").run()
    db.prepare(
      "INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)"
    ).run(1, "不应被 repair 拷入", 9_000_000)
    repairVersion12(db)
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM name_cache_chat").get()
    ).toEqual({ n: 0 })
  })
})
