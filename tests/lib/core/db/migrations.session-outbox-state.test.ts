import Database from "better-sqlite3"
import * as sqliteVec from "sqlite-vec"
import { afterEach, describe, expect, it } from "vitest"
import { migrateDatabase } from "@/lib/core/db/migrations/index"
import { Repo } from "@/lib/core/db/repo"
import { OUTBOX_MAX_ATTEMPTS } from "@/lib/core/db/repositories/outbox"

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

describe("v13 迁移:会话显式状态机与出站死信终态", () => {
  it("从 v12 升级后回填 mode / last_bot_reply_at / last_user_at", () => {
    const db = createDb()
    migrateDatabase(db, 3, 12)
    db.prepare(
      `INSERT INTO sessions (key, session_id, resume_id, human_mode, human_since, updated_at)
       VALUES ('qq:1:10', 'sid-bot', 'sid-bot', 0, NULL, 5000),
              ('qq:1:11', 'sid-human', NULL, 1, 4000, 4500)`
    ).run()

    migrateDatabase(db, 3, 13)

    const repo = new Repo(db)
    const bot = repo.getSessionState("qq:1:10")
    const human = repo.getSessionState("qq:1:11")
    expect(bot).toMatchObject({
      mode: "bot_idle",
      epoch: 0,
      humanMode: false,
      resumeId: "sid-bot",
    })
    expect(human).toMatchObject({
      mode: "handoff_waiting",
      epoch: 0,
      humanMode: true,
    })
  })

  it("setLastQuestion 与 beginTurn 刷新 updated_at 不掩盖陈旧 last_bot_reply_at(修复 resumeTtlMs 失效)", () => {
    const db = createDb()
    migrateDatabase(db, 3, 13)
    const repo = new Repo(db)

    repo.setSessionId("qq:1:2", "sid-stale")
    // 模拟上次 AI 回复在 10 分钟前
    const tenMinAgo = Date.now() - 10 * 60_000
    db.prepare(
      "UPDATE sessions SET last_bot_reply_at = ?, updated_at = ? WHERE key = 'qq:1:2'"
    ).run(tenMinAgo, tenMinAgo)

    // 新提问入站:gateway 写 lastQuestion、orchestrator 调 beginTurn 刷 updated_at
    repo.setLastQuestion("qq:1:2", "新的问题")
    repo.beginTurn("qq:1:2")

    // 5 分钟 TTL 下必须识别出上次回复已过期，返回 undefined 开新对话
    expect(repo.getResumeId("qq:1:2", 5 * 60_000)).toBeUndefined()
    expect(repo.getSessionId("qq:1:2")).toBe("sid-stale")
  })

  it("epoch 并发守卫阻止重置或转人工后在途回合覆写状态", () => {
    const db = createDb()
    migrateDatabase(db, 3, 13)
    const repo = new Repo(db)

    const { epoch } = repo.beginTurn("qq:1:2")
    // 回合执行途中用户触发重置 → epoch 自增
    repo.clearResumeId("qq:1:2")
    expect(repo.completeTurnIfEpoch("qq:1:2", epoch, "sid-late")).toBe(false)
    expect(repo.getResumeId("qq:1:2")).toBeUndefined()

    // 新回合正常提交
    const next = repo.beginTurn("qq:1:2")
    expect(repo.completeTurnIfEpoch("qq:1:2", next.epoch, "sid-fresh")).toBe(
      true
    )
    expect(repo.getResumeId("qq:1:2")).toBe("sid-fresh")
  })

  it("群管发言顺延人工接待超时，避免真人排查途中被 30 分钟机械打断", () => {
    const db = createDb()
    migrateDatabase(db, 3, 13)
    const repo = new Repo(db)

    repo.setHumanMode("qq:100:200", true)
    db.prepare("UPDATE sessions SET human_since = 1000 WHERE key = ?").run(
      "qq:100:200"
    )
    // 管理员在 t=25_000 发言互动
    expect(repo.recordAdminChatActivity("qq", "100", 25_000)).toBe(1)
    expect(repo.getSessionState("qq:100:200")?.mode).toBe("handoff_active")

    // cutoff=20_000 时:虽距 human_since(1000) 已超期，但距 last_admin_at(25_000) 未超期
    expect(repo.expiredHumanSessions(20_000)).toEqual([])
    expect(repo.expiredHumanSessions(30_000)).toEqual(["qq:100:200"])
  })

  it("outbox 达到最大重试次数或永久拒收后转入死信，不再被 claimDue 无限拉起", () => {
    const db = createDb()
    migrateDatabase(db, 3, 13)
    const repo = new Repo(db)
    const action = {
      channel: "qq" as const,
      chatId: "1",
      text: "hello",
      deliveryKey: "dead-test",
    }

    let ts = 100
    let claimed = repo.outbox.enqueueAndClaim(action, ts)!
    for (let i = 1; i < OUTBOX_MAX_ATTEMPTS; i++) {
      expect(
        repo.outbox.markFailed(
          claimed.id,
          "temp timeout",
          ts + 10,
          claimed.claimToken
        )
      ).toBe(true)
      ts += 20
      const due = repo.outbox.claimDue(1, ts)
      expect(due).toHaveLength(1)
      claimed = due[0]!
    }

    // 第 OUTBOX_MAX_ATTEMPTS 次失败后自动写入 dead_at
    expect(
      repo.outbox.markFailed(
        claimed.id,
        "temp timeout",
        ts + 10,
        claimed.claimToken
      )
    ).toBe(true)
    expect(repo.outbox.deadCount()).toBe(1)
    expect(repo.outbox.claimDue(5, ts + 100_000)).toEqual([])
  })
})
