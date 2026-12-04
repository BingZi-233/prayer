import { describe, it, expect } from "vitest"
import {
  makeSessionKey,
  makeDedupeKey,
  makeChatRef,
  parseSessionKey,
  legacySessionKeyToCanonical,
} from "@/lib/core/chat/ids"

describe("session key 编解码", () => {
  it("sessionKey 与 parse 往返（含 TG 负 chatId）", () => {
    const key = makeSessionKey("tg", "-100123", "42")
    expect(key).toBe("tg:-100123:42")
    expect(parseSessionKey(key)).toEqual({
      channel: "tg",
      chatId: "-100123",
      userId: "42",
    })
  })

  it("legacy QQ 键升级", () => {
    expect(legacySessionKeyToCanonical("123:456")).toBe("qq:123:456")
    expect(legacySessionKeyToCanonical("qq:123:456")).toBe("qq:123:456")
  })

  it("dedupeKey", () => {
    expect(makeDedupeKey("qq", "1", "99")).toBe("qq:1:99")
  })

  it("非法 key 返回 null", () => {
    expect(parseSessionKey("nope")).toBeNull()
    expect(parseSessionKey("")).toBeNull()
    expect(parseSessionKey("discord:1:2")).toBeNull()
  })

  it("qqbot 含冒号的 chatId 往返", () => {
    const groupKey = makeSessionKey("qqbot", "g:group-oid", "member-oid")
    expect(groupKey).toBe("qqbot:g:group-oid:member-oid")
    expect(parseSessionKey(groupKey)).toEqual({
      channel: "qqbot",
      chatId: "g:group-oid",
      userId: "member-oid",
    })
    const c2cKey = makeSessionKey("qqbot", "u:user-oid", "user-oid")
    expect(parseSessionKey(c2cKey)).toEqual({
      channel: "qqbot",
      chatId: "u:user-oid",
      userId: "user-oid",
    })
    expect(makeChatRef("qqbot", "g:group-oid")).toBe("qqbot:g:group-oid")
    expect(makeDedupeKey("qqbot", "g:group-oid", "msg-1")).toBe(
      "qqbot:g:group-oid:msg-1"
    )
  })
})
