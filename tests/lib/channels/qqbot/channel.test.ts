import { describe, expect, it, vi } from "vitest"
import { QqBotChannel, formatQqBotDetail } from "@/lib/channels/qqbot"
import { QqBotApiError, type QqBotApi } from "@/lib/channels/qqbot/api"
import type { QqBotGateway } from "@/lib/channels/qqbot/gateway"

describe("QqBotChannel", () => {
  it("capabilities / 旁路：单聊关闭，群跟随开关", () => {
    const ch = new QqBotChannel({
      appId: "app",
      appSecret: "sec",
      bypassEnabled: true,
    })
    expect(ch.id).toBe("qqbot")
    expect(ch.capabilities).toMatchObject({
      canNotifyOwnAdminSurface: false,
      supportsAdminCommands: false,
      supportsMemberList: false,
      supportsGroupList: false,
      supportsMediaDownload: true,
      supportsBypassPipeline: true,
    })
    expect(ch.isBypassEnabled("g:oid")).toBe(true)
    expect(ch.isBypassEnabled("u:oid")).toBe(false)
    const off = new QqBotChannel({
      appId: "app",
      appSecret: "sec",
      bypassEnabled: false,
    })
    expect(off.capabilities.supportsBypassPipeline).toBe(false)
    expect(off.isBypassEnabled("g:oid")).toBe(false)
  })

  it("send 按 chatId 前缀路由，replyToId 带 msg_id 与递增 msg_seq", async () => {
    const api = {
      sendGroupMessage: vi.fn(async () => {}),
      sendC2CMessage: vi.fn(async () => {}),
    }
    const ch = new QqBotChannel({
      appId: "app",
      appSecret: "sec",
      api: api as unknown as QqBotApi,
      gateway: {
        start: async () => {},
        stop: async () => {},
        isConnected: () => true,
        stats: () => ({
          reconnects: 0,
          staleReconnects: 0,
          connectionErrors: 0,
        }),
      } as unknown as QqBotGateway,
    })
    await ch.send({
      channel: "qqbot",
      chatId: "g:group-oid",
      text: "hello",
      replyToId: "mid",
      chunkIndex: 1,
    })
    expect(api.sendGroupMessage).toHaveBeenCalledWith("group-oid", {
      msg_type: 2,
      markdown: { content: "hello" },
      msg_id: "mid",
      msg_seq: 2,
    })
    await ch.send({
      channel: "qqbot",
      chatId: "u:user-oid",
      text: "hi",
    })
    expect(api.sendC2CMessage).toHaveBeenCalledWith("user-oid", {
      msg_type: 2,
      markdown: { content: "hi" },
    })
    await expect(
      ch.send({ channel: "qqbot", chatId: "bad", text: "x" })
    ).rejects.toThrow(/无法识别 chatId/)
  })

  function channelWith(api: Record<string, unknown>): QqBotChannel {
    return new QqBotChannel({
      appId: "app",
      appSecret: "sec",
      api: api as unknown as QqBotApi,
      gateway: {} as unknown as QqBotGateway,
    })
  }

  it("Markdown 被平台拒收时改发纯文本", async () => {
    const sendGroupMessage = vi
      .fn()
      .mockRejectedValueOnce(
        new QqBotApiError("rejected", { errCode: 11255, httpStatus: 400 })
      )
      .mockResolvedValueOnce(undefined)
    const ch = channelWith({ sendGroupMessage })
    await ch.send({ channel: "qqbot", chatId: "g:oid", text: "**粗** `c`" })
    expect(sendGroupMessage).toHaveBeenLastCalledWith("oid", {
      msg_type: 0,
      content: "粗 c",
    })
  })

  it("网络/5xx 错误不降级,抛给 outbox 重试", async () => {
    const sendGroupMessage = vi
      .fn()
      .mockRejectedValue(new QqBotApiError("HTTP 502", { httpStatus: 502 }))
    const ch = channelWith({ sendGroupMessage })
    await expect(
      ch.send({ channel: "qqbot", chatId: "g:oid", text: "x" })
    ).rejects.toThrow(/502/)
    expect(sendGroupMessage).toHaveBeenCalledTimes(1)
  })

  it("formatQqBotDetail 含 rx / 重连 / session", () => {
    expect(
      formatQqBotDetail(
        {
          lastRxAt: 1_000,
          reconnects: 2,
          staleReconnects: 1,
          connectionErrors: 3,
          sessionId: "s",
          resumed: true,
        },
        6_000
      )
    ).toBe(
      "rx=5s ago reconnects=2 stale-reconnects=1 connection-errors=3 session=resume"
    )
  })
})
