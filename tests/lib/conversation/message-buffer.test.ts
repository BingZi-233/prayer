import { describe, it, expect, beforeEach } from "vitest"
import type Database from "better-sqlite3"
import { openDb } from "@/lib/core/db/index"
import { Repo } from "@/lib/core/db/repo"
import { bus } from "@/lib/core/bus"
import { registerMessageBuffer } from "@/lib/conversation/message-buffer"
import type { IncomingMessage } from "@/lib/core/chat/events"

let db: Database.Database
let repo: Repo

function buffered(channel: string, chatId: string) {
  return db
    .prepare(
      `SELECT user_id AS userId, sender_role AS senderRole, text
       FROM group_messages
       WHERE channel = ? AND group_id = ?
       ORDER BY created_at ASC, id ASC`
    )
    .all(channel, chatId) as {
    userId: string
    senderRole: string | null
    text: string
  }[]
}

function msg(over: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    channel: "qq" as const,
    chatId: "100",
    userId: "200",
    messageId: "1",
    rawText: "hi",
    atList: [],
    ...over,
  }
}

beforeEach(() => {
  bus.removeAllListeners()
  db = openDb(":memory:", 3)
  repo = new Repo(db)
})

describe("message-buffer", () => {
  it("普通用户群消息落库(含 senderRole)", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qq" as const, chatId: "100" }],
    })
    bus.emit("message.received", msg({ senderRole: "admin", rawText: "答案" }))
    const win = buffered("qq", "100")
    expect(win).toHaveLength(1)
    expect(win[0].senderRole).toBe("admin")
    stop()
  })

  it("排除管理群 / bot 自己 / 空文本", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qq" as const, chatId: "100" }],
    })
    bus.emit("message.received", msg({ chatId: "999", rawText: "管理群" }))
    bus.emit("message.received", msg({ userId: "1", rawText: "bot 自己" }))
    bus.emit("message.received", msg({ rawText: "   " }))
    expect(buffered("qq", "100")).toHaveLength(0)
    expect(buffered("qq", "999")).toHaveLength(0)
    stop()
  })

  it("bot 用字符串比较,数字 userId 不误伤", () => {
    // IncomingMessage.userId 已是 string;仍验证 botQQ number → String 后过滤
    const stop = registerMessageBuffer({
      repo,
      botQQ: 555,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qq" as const, chatId: "100" }],
    })
    bus.emit("message.received", msg({ userId: "555", rawText: "bot" }))
    bus.emit("message.received", msg({ userId: "556", rawText: "用户" }))
    const win = buffered("qq", "100")
    expect(win).toHaveLength(1)
    expect(win[0].userId).toBe("556")
    stop()
  })

  it("teardown 后不再落库", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qq" as const, chatId: "100" }],
    })
    stop()
    bus.emit("message.received", msg({ rawText: "之后" }))
    expect(buffered("qq", "100")).toHaveLength(0)
  })

  it("非生效群消息不落库", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qq" as const, chatId: "100" }],
    })
    bus.emit("message.received", msg({ chatId: "888", rawText: "非生效群" }))
    expect(buffered("qq", "888")).toHaveLength(0)
    stop()
  })

  it("TG 生效 chat 可落库", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "tg" as const, chatId: "-100123" }],
    })
    bus.emit(
      "message.received",
      msg({
        channel: "tg" as const,
        chatId: "-100123",
        userId: "42",
        rawText: "tg 消息",
      })
    )
    const win = buffered("tg", "-100123")
    expect(win).toHaveLength(1)
    expect(win[0].text).toBe("tg 消息")
    stop()
  })

  it("qqbot 单聊即使放行也不入群缓冲，群消息仍缓冲", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qqbot" as const, chatId: "g:group-oid" }],
      qqbotC2cEnabled: true,
    })
    bus.emit(
      "message.received",
      msg({
        channel: "qqbot" as const,
        chatId: "u:user-oid",
        userId: "user-oid",
        rawText: "私聊",
        botMentioned: true,
      })
    )
    bus.emit(
      "message.received",
      msg({
        channel: "qqbot" as const,
        chatId: "g:group-oid",
        userId: "member-oid",
        rawText: "群消息",
      })
    )
    expect(buffered("qqbot", "u:user-oid")).toHaveLength(0)
    expect(buffered("qqbot", "g:group-oid").map((w) => w.text)).toEqual([
      "群消息",
    ])
    stop()
  })

  it("重置/帮助/转人工整句不缓冲", () => {
    const stop = registerMessageBuffer({
      repo,
      botQQ: 1,
      adminSurface: { channel: "qq" as const, chatId: "999" },
      enabledChats: [{ channel: "qq" as const, chatId: "100" }],
    })
    for (const rawText of ["重置", "帮助", "人工", "怎么充值"]) {
      bus.emit("message.received", msg({ rawText, messageId: rawText }))
    }
    const win = buffered("qq", "100")
    expect(win.map((w) => w.text)).toEqual(["怎么充值"])
    stop()
  })
})
