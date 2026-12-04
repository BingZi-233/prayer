import { describe, expect, it, vi } from "vitest"
import {
  QqBotApi,
  QqBotApiError,
  QQBOT_ERR_DEDUPED,
} from "@/lib/channels/qqbot/api"
import type { TokenManager } from "@/lib/channels/qqbot/token"

function tokenStub(token = "tok"): TokenManager {
  return { getToken: vi.fn(async () => token) } as unknown as TokenManager
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(body),
  } as Response
}

describe("QqBotApi", () => {
  it("群/单聊路由与 msg_id+msg_seq", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse({}))
    const api = new QqBotApi({
      token: tokenStub(),
      appId: "app-1",
      fetchFn,
    })
    await api.sendGroupMessage("g-oid", {
      content: "hi",
      msg_type: 0,
      msg_id: "mid",
      msg_seq: 2,
    })
    await api.sendC2CMessage("u-oid", { content: "yo", msg_type: 0 })
    expect(fetchFn).toHaveBeenCalledTimes(2)
    const [groupUrl, groupInit] = fetchFn.mock.calls[0] as [string, RequestInit]
    expect(groupUrl).toBe("https://api.bot.qq.com/v2/groups/g-oid/messages")
    expect(groupInit.headers).toMatchObject({
      Authorization: "QQBot tok",
      "X-Union-Appid": "app-1",
    })
    expect(JSON.parse(String(groupInit.body))).toEqual({
      content: "hi",
      msg_type: 0,
      msg_id: "mid",
      msg_seq: 2,
    })
    const [c2cUrl, c2cInit] = fetchFn.mock.calls[1] as [string, RequestInit]
    expect(c2cUrl).toBe("https://api.bot.qq.com/v2/users/u-oid/messages")
    expect(JSON.parse(String(c2cInit.body))).toEqual({
      content: "yo",
      msg_type: 0,
    })
  })

  it("40054005 视为已发送成功", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          err_code: QQBOT_ERR_DEDUPED,
          message: "duplicated",
          trace_id: "t1",
        },
        false,
        400
      )
    )
    const api = new QqBotApi({ token: tokenStub(), appId: "app", fetchFn })
    await expect(
      api.sendGroupMessage("g", {
        content: "x",
        msg_type: 0,
        msg_id: "m",
        msg_seq: 1,
      })
    ).resolves.toBeUndefined()
  })

  it("其它 err_code 抛错且带 err_code / trace_id，不泄露 token", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          err_code: 40034128,
          message: "limit token=leak-me",
          trace_id: "tr-9",
        },
        false,
        400
      )
    )
    const api = new QqBotApi({
      token: tokenStub("secret-token"),
      appId: "app",
      fetchFn,
    })
    try {
      await api.sendC2CMessage("u", { content: "x", msg_type: 0 })
      throw new Error("should throw")
    } catch (err) {
      expect(err).toBeInstanceOf(QqBotApiError)
      const e = err as QqBotApiError
      expect(e.errCode).toBe(40034128)
      expect(e.traceId).toBe("tr-9")
      expect(e.message).toContain("40034128")
      expect(e.message).toContain("tr-9")
      expect(e.message).not.toContain("secret-token")
    }
  })

  it("GET /gateway 返回 url", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(jsonResponse({ url: "wss://gateway.example/ws" }))
    const api = new QqBotApi({ token: tokenStub(), appId: "app", fetchFn })
    await expect(api.getGateway()).resolves.toBe("wss://gateway.example/ws")
    expect(fetchFn.mock.calls[0][0]).toBe("https://api.bot.qq.com/gateway")
  })
})
