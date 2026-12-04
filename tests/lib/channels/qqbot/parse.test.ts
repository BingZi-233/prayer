import { describe, expect, it } from "vitest"
import {
  collectQqBotImageUrls,
  normalizeMediaUrl,
  parseQqBotEvent,
  parseQqBotTarget,
  stripAtMarks,
} from "@/lib/channels/qqbot/parse"

const groupAuthor = {
  member_openid: "member-1",
  member_role: "admin",
}

describe("parseQqBotEvent", () => {
  it("GROUP_AT_MESSAGE_CREATE → 群消息且 botMentioned", () => {
    const msg = parseQqBotEvent("GROUP_AT_MESSAGE_CREATE", {
      id: "mid-1",
      content: "你好 <@other>",
      group_openid: "group-oid",
      author: groupAuthor,
      mentions: [{ member_openid: "other", is_you: false }],
    })
    expect(msg).toEqual({
      channel: "qqbot",
      chatId: "g:group-oid",
      userId: "member-1",
      messageId: "mid-1",
      rawText: "你好",
      atList: ["other"],
      botMentioned: true,
      senderRole: "admin",
    })
  })

  it("GROUP_MESSAGE_CREATE 按 is_you 判定 @bot", () => {
    const mentioned = parseQqBotEvent("GROUP_MESSAGE_CREATE", {
      id: "mid-2",
      content: "全量 <@bot>",
      group_openid: "group-oid",
      author: { member_openid: "member-1" },
      mentions: [{ member_openid: "bot", is_you: true }],
    })
    expect(mentioned?.botMentioned).toBe(true)
    expect(mentioned?.atList).toEqual([])
    expect(mentioned?.senderRole).toBe("member")

    const plain = parseQqBotEvent("GROUP_MESSAGE_CREATE", {
      id: "mid-3",
      content: "闲聊",
      group_openid: "group-oid",
      author: { member_openid: "member-1" },
      mentions: [{ member_openid: "someone" }],
    })
    expect(plain?.botMentioned).toBe(false)
    expect(plain?.atList).toEqual(["someone"])
  })

  it("C2C_MESSAGE_CREATE 用 user_openid，缺省回退 author.id", () => {
    expect(
      parseQqBotEvent("C2C_MESSAGE_CREATE", {
        id: "c2c-1",
        content: "私聊 <@x>",
        author: { user_openid: "user-oid" },
      })
    ).toEqual({
      channel: "qqbot",
      chatId: "u:user-oid",
      userId: "user-oid",
      messageId: "c2c-1",
      rawText: "私聊",
      atList: [],
      botMentioned: true,
      senderRole: "member",
    })
    expect(
      parseQqBotEvent("C2C_MESSAGE_CREATE", {
        id: "c2c-2",
        content: "hi",
        author: { id: "fallback-id" },
      })?.userId
    ).toBe("fallback-id")
  })

  it("忽略 bot 自身消息与未知事件", () => {
    expect(
      parseQqBotEvent("GROUP_AT_MESSAGE_CREATE", {
        id: "b1",
        content: "x",
        group_openid: "g",
        author: { member_openid: "m", bot: true },
      })
    ).toBeNull()
    expect(parseQqBotEvent("GUILD_MESSAGE_CREATE", { id: "x" })).toBeNull()
    expect(parseQqBotEvent("GROUP_AT_MESSAGE_CREATE", { id: "x" })).toBeNull()
  })
})

describe("qqbot parse helpers", () => {
  it("剥离 <@...> 并规范化媒体 URL", () => {
    expect(stripAtMarks("a <@x> b <@all>")).toBe("a  b")
    expect(normalizeMediaUrl("//img.example/a.png")).toBe(
      "https://img.example/a.png"
    )
    expect(normalizeMediaUrl("https://ok")).toBe("https://ok")
  })

  it("只收集 image/ 附件", () => {
    expect(
      collectQqBotImageUrls({
        attachments: [
          { url: "//cdn/a.png", content_type: "image/png" },
          { url: "https://cdn/b.mp4", content_type: "video/mp4" },
          { url: "https://cdn/c.jpg", content_type: "IMAGE/JPEG" },
        ],
      })
    ).toEqual(["//cdn/a.png", "https://cdn/c.jpg"])
  })

  it("parseQqBotTarget 识别 g:/u: 前缀", () => {
    expect(parseQqBotTarget("g:abc")).toEqual({ kind: "group", openid: "abc" })
    expect(parseQqBotTarget("u:xyz")).toEqual({ kind: "c2c", openid: "xyz" })
    expect(parseQqBotTarget("abc")).toBeNull()
    expect(parseQqBotTarget("g:")).toBeNull()
  })
})
