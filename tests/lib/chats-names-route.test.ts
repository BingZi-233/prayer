import { beforeEach, describe, expect, it, vi } from "vitest"

const {
  getAppContextMock,
  getRuntimeMock,
  getNameCacheMock,
  fetchTelegramChatTitleMock,
} = vi.hoisted(() => ({
  getAppContextMock: vi.fn(),
  getRuntimeMock: vi.fn(),
  getNameCacheMock: vi.fn(),
  fetchTelegramChatTitleMock: vi.fn(),
}))

vi.mock("@/lib/core/app-context", () => ({
  getAppContext: getAppContextMock,
}))
vi.mock("@/lib/runtime", () => ({
  getRuntime: getRuntimeMock,
}))
vi.mock("@/lib/core/chat/name-cache", () => ({
  getNameCache: getNameCacheMock,
}))
vi.mock("@/lib/channels/tg/resolve-title", () => ({
  fetchTelegramChatTitle: fetchTelegramChatTitleMock,
}))

import { GET } from "@/app/api/chats/names/route"

function makeCache(
  over: {
    listCachedChatNames?: () => {
      channel: "qq" | "tg"
      chatId: string
      chatName: string
    }[]
    getGroupsList?: () =>
      | {
          channel: "qq" | "tg"
          chatId: string
          chatName: string
        }[]
      | undefined
    setGroupsList?: ReturnType<typeof vi.fn>
    getChatName?: (channel: string, chatId: string) => string | undefined
    setChatName?: ReturnType<typeof vi.fn>
  } = {}
) {
  return {
    listCachedChatNames: over.listCachedChatNames ?? (() => []),
    getGroupsList: over.getGroupsList ?? (() => undefined),
    setGroupsList: over.setGroupsList ?? vi.fn(),
    getChatName: over.getChatName ?? (() => undefined),
    setChatName: over.setChatName ?? vi.fn(),
  }
}

beforeEach(() => {
  getAppContextMock.mockReset()
  getRuntimeMock.mockReset()
  getNameCacheMock.mockReset()
  fetchTelegramChatTitleMock.mockReset()
  getAppContextMock.mockReturnValue({
    cfg: { enabledChats: [], telegramBotToken: "" },
  })
  getRuntimeMock.mockReturnValue({
    getGroups: vi.fn().mockResolvedValue(undefined),
    getChannel: vi.fn().mockReturnValue(undefined),
  })
})

describe("GET /api/chats/names", () => {
  it("返回 {channel, chatId, name}，合并缓存与 qq.listChats", async () => {
    const setGroupsList = vi.fn()
    getNameCacheMock.mockReturnValue(
      makeCache({
        listCachedChatNames: () => [
          { channel: "tg", chatId: "-100", chatName: "TG群" },
        ],
        setGroupsList,
      })
    )
    const getGroups = vi.fn(async (channel: string) => {
      if (channel === "qq") return [{ id: "111", name: "群甲" }]
      return undefined
    })
    getRuntimeMock.mockReturnValue({
      getGroups,
      getChannel: vi.fn().mockReturnValue(undefined),
    })

    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.data).toEqual([
      { channel: "qq", chatId: "111", name: "群甲" },
      { channel: "tg", chatId: "-100", name: "TG群" },
    ])
    expect(setGroupsList).toHaveBeenCalledWith([
      { channel: "qq", chatId: "111", chatName: "群甲" },
    ])
    expect(
      body.data.every((r: { groupId?: unknown }) => r.groupId == null)
    ).toBe(true)
  })

  it("QQ 群列表缓存命中则不再 listChats", async () => {
    getNameCacheMock.mockReturnValue(
      makeCache({
        getGroupsList: () => [{ channel: "qq", chatId: "1", chatName: "甲" }],
      })
    )
    const getGroups = vi.fn().mockResolvedValue(undefined)
    getRuntimeMock.mockReturnValue({
      getGroups,
      getChannel: vi.fn().mockReturnValue(undefined),
    })

    const body = await (await GET()).json()
    expect(body.data).toEqual([{ channel: "qq", chatId: "1", name: "甲" }])
    expect(getGroups).not.toHaveBeenCalledWith("qq")
  })

  it("enabledChats 走通道 resolveChatTitle", async () => {
    getNameCacheMock.mockReturnValue(makeCache())
    getAppContextMock.mockReturnValue({
      cfg: {
        enabledChats: [{ channel: "tg", chatId: "-9" }],
        telegramBotToken: "tok",
      },
    })
    const resolveChatTitle = vi.fn().mockResolvedValue("标题")
    getRuntimeMock.mockReturnValue({
      getGroups: vi.fn().mockResolvedValue(undefined),
      getChannel: vi.fn().mockReturnValue({ resolveChatTitle }),
    })

    const body = await (await GET()).json()
    expect(body.data).toEqual([{ channel: "tg", chatId: "-9", name: "标题" }])
    expect(resolveChatTitle).toHaveBeenCalledWith("-9")
    expect(fetchTelegramChatTitleMock).not.toHaveBeenCalled()
  })

  it("TG 通道缺失时走 fetchTelegramChatTitle 兜底", async () => {
    const setChatName = vi.fn()
    getNameCacheMock.mockReturnValue(makeCache({ setChatName }))
    getAppContextMock.mockReturnValue({
      cfg: {
        enabledChats: [{ channel: "tg", chatId: "-9" }],
        telegramBotToken: "tok",
      },
    })
    getRuntimeMock.mockReturnValue({
      getGroups: vi.fn().mockResolvedValue(undefined),
      getChannel: vi.fn().mockReturnValue(undefined),
    })
    fetchTelegramChatTitleMock.mockResolvedValue("Bot标题")

    const body = await (await GET()).json()
    expect(body.data).toEqual([
      { channel: "tg", chatId: "-9", name: "Bot标题" },
    ])
    expect(fetchTelegramChatTitleMock).toHaveBeenCalledWith("tok", "-9")
    expect(setChatName).toHaveBeenCalledWith("tg", "-9", "Bot标题")
  })
})
