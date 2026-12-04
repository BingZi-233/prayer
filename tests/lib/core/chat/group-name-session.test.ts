import { describe, it, expect } from "vitest"
import { sessionKeyParts } from "@/lib/core/chat/group-name"

describe("sessionKeyParts", () => {
  it("解析 tg 三元键含负 chatId", () => {
    expect(sessionKeyParts("tg:-1002816910724:2118120294")).toEqual({
      groupId: -1002816910724,
      chatId: "-1002816910724",
      userId: "2118120294",
      channel: "tg",
    })
  })

  it("解析 qqbot 含冒号 chatId", () => {
    expect(sessionKeyParts("qqbot:g:group-oid:member-oid")).toEqual({
      groupId: 0,
      chatId: "g:group-oid",
      userId: "member-oid",
      channel: "qqbot",
    })
  })

  it("解析 qq 三元键与旧两段键", () => {
    expect(sessionKeyParts("qq:187976588:1")).toEqual({
      groupId: 187976588,
      chatId: "187976588",
      userId: "1",
      channel: "qq",
    })
    expect(sessionKeyParts("187976588:1")).toEqual({
      groupId: 187976588,
      chatId: "187976588",
      userId: "1",
      channel: "qq",
    })
  })
})
