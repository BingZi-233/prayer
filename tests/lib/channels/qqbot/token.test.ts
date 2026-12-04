import { describe, expect, it, vi } from "vitest"
import { TokenManager } from "@/lib/channels/qqbot/token"

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response
}

describe("TokenManager", () => {
  it("缓存 token，到期前约 60 秒才刷新", async () => {
    let now = 1_000_000
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ access_token: "tok-a", expires_in: "7200" })
      )
      .mockResolvedValueOnce(
        jsonResponse({ access_token: "tok-b", expires_in: 7200 })
      )
    const tm = new TokenManager({
      appId: "app",
      clientSecret: "secret",
      fetchFn,
      now: () => now,
    })
    expect(await tm.getToken()).toBe("tok-a")
    expect(await tm.getToken()).toBe("tok-a")
    expect(fetchFn).toHaveBeenCalledTimes(1)
    now = 1_000_000 + (7200 - 60) * 1000 - 1
    expect(await tm.getToken()).toBe("tok-a")
    now = 1_000_000 + (7200 - 60) * 1000
    expect(await tm.getToken()).toBe("tok-b")
    expect(fetchFn).toHaveBeenCalledTimes(2)
    const [, init] = fetchFn.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      appId: "app",
      clientSecret: "secret",
    })
  })

  it("并发 getToken 共享同一次在飞刷新", async () => {
    let resolveFetch: (v: Response) => void
    const fetchFn = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        })
    )
    const tm = new TokenManager({
      appId: "app",
      clientSecret: "secret",
      fetchFn,
    })
    const p1 = tm.getToken()
    const p2 = tm.getToken()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    resolveFetch!(jsonResponse({ access_token: "shared", expires_in: 7200 }))
    expect(await p1).toBe("shared")
    expect(await p2).toBe("shared")
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it("HTTP 200 但 body.code 非 0 视为失败", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ code: 11231, message: "invalid secret" })
      )
    const tm = new TokenManager({
      appId: "app",
      clientSecret: "super-secret",
      fetchFn,
    })
    await expect(tm.getToken()).rejects.toThrow(/11231/)
    await expect(tm.getToken()).rejects.toThrow(/invalid secret/)
  })
})
