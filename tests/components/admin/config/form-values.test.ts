import { describe, expect, it } from "vitest"
import type { ChatRef } from "@/lib/core/chat/types"
import {
  qqChatIds,
  tgChatIds,
  qqbotGroupOpenids,
  withQqChats,
  withTgChats,
  withQqBotGroups,
  withoutAdminChat,
  adminQqId,
  parseChatIdParts,
  mergeTgChats,
  parseQqBotGroupOpenid,
  mergeQqBotGroups,
} from "@/components/admin/config/form-values"

const qq = (chatId: string): ChatRef => ({ channel: "qq", chatId })
const tg = (chatId: string): ChatRef => ({ channel: "tg", chatId })
const qqbot = (chatId: string): ChatRef => ({ channel: "qqbot", chatId })

describe("qqChatIds / tgChatIds", () => {
  it("按渠道抽出 chat id，QQ 丢掉非正整数", () => {
    const chats = [qq("100"), qq("0"), qq("abc"), tg("-1001"), tg("42")]
    expect(qqChatIds(chats)).toEqual([100])
    expect(tgChatIds(chats)).toEqual(["-1001", "42"])
  })
})

describe("withQqChats / withTgChats", () => {
  it("替换对应渠道、保留另一渠道", () => {
    const chats = [qq("1"), tg("-100"), qq("2")]
    expect(withQqChats(chats, [3, 4])).toEqual([tg("-100"), qq("3"), qq("4")])
    expect(withTgChats(chats, ["-200", "9"])).toEqual([
      qq("1"),
      qq("2"),
      tg("-200"),
      tg("9"),
    ])
  })
})

describe("withoutAdminChat", () => {
  it("管理面为空或 chatId 空白时原样返回", () => {
    const chats = [qq("1"), tg("2")]
    expect(withoutAdminChat(chats, null)).toBe(chats)
    expect(withoutAdminChat(chats, { channel: "qq", chatId: "  " })).toBe(chats)
  })

  it("剔除与管理面同一 chat，并先 trim", () => {
    const chats = [qq("1"), qq("2"), tg("-100")]
    expect(withoutAdminChat(chats, { channel: "qq", chatId: " 1 " })).toEqual([
      qq("2"),
      tg("-100"),
    ])
  })
})

describe("adminQqId", () => {
  it("只认 QQ 正整数，其它通道或空为 0", () => {
    expect(adminQqId({ channel: "qq", chatId: "88" })).toBe(88)
    expect(adminQqId({ channel: "qq", chatId: "0" })).toBe(0)
    expect(adminQqId({ channel: "tg", chatId: "-100" })).toBe(0)
    expect(adminQqId(null)).toBe(0)
    expect(adminQqId(undefined)).toBe(0)
  })
})

describe("parseChatIdParts", () => {
  it("按空白/逗号/分号拆分并去重，非法段丢掉", () => {
    expect(parseChatIdParts("qq", "1, 2;2  abc  3")).toEqual(["1", "2", "3"])
    expect(parseChatIdParts("tg", " -1001  42,-1001 ")).toEqual(["-1001", "42"])
  })
})

describe("mergeTgChats", () => {
  it("在已有 id 上合并草稿，去重且保留插入顺序", () => {
    expect(mergeTgChats(["1"], "2, 1", " 3 ")).toEqual(["1", "2", "3"])
    expect(mergeTgChats(undefined as unknown as string[], "9")).toEqual(["9"])
  })
})

describe("qqbotGroupOpenids / withQqBotGroups", () => {
  it("抽出 g: 前缀并只替换 qqbot 渠道", () => {
    const chats = [qq("1"), qqbot("g:aaa"), qqbot("g:bbb"), tg("-1")]
    expect(qqbotGroupOpenids(chats)).toEqual(["aaa", "bbb"])
    expect(qqbotGroupOpenids([qqbot("u:user")])).toEqual([])
    expect(withQqBotGroups(chats, ["ccc"])).toEqual([
      qq("1"),
      tg("-1"),
      qqbot("g:ccc"),
    ])
  })
})

describe("parseQqBotGroupOpenid / mergeQqBotGroups", () => {
  it("允许带或不带 g:，拒绝单聊 u: 与空", () => {
    expect(parseQqBotGroupOpenid(" abc ")).toBe("abc")
    expect(parseQqBotGroupOpenid("g:abc")).toBe("abc")
    expect(parseQqBotGroupOpenid("u:user")).toBeNull()
    expect(parseQqBotGroupOpenid("g:u:user")).toBeNull()
    expect(parseQqBotGroupOpenid("")).toBeNull()
    expect(parseQqBotGroupOpenid("g:")).toBeNull()
  })

  it("合并草稿去重且保留插入顺序", () => {
    expect(mergeQqBotGroups(["a"], "g:b, a", " c ")).toEqual(["a", "b", "c"])
    expect(mergeQqBotGroups(undefined as unknown as string[], "g:x")).toEqual([
      "x",
    ])
  })
})
