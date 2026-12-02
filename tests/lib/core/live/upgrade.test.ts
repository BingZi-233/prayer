import { describe, expect, it } from "vitest"
import {
  authorizeLiveUpgrade,
  isLiveUpgradePath,
  requestUrlOf,
} from "@/lib/core/live/upgrade"

const URL_ = "http://admin.local:3000/api/live"
const PROD = { ADMIN_TOKEN: "secret", NODE_ENV: "production" }

function headers(init: Record<string, string>) {
  return new Headers({ host: "admin.local:3000", ...init })
}

describe("authorizeLiveUpgrade", () => {
  it("未设 ADMIN_TOKEN:生产拒绝,开发放行", () => {
    expect(
      authorizeLiveUpgrade(URL_, headers({}), { NODE_ENV: "production" })
    ).toMatchObject({ ok: false, status: 403 })
    expect(
      authorizeLiveUpgrade(URL_, headers({}), { NODE_ENV: "development" })
    ).toEqual({ ok: true })
  })

  it("cookie 正确 + 同源 Origin 放行", () => {
    expect(
      authorizeLiveUpgrade(
        URL_,
        headers({
          cookie: "theme=dark; admin_token=secret",
          origin: "http://admin.local:3000",
        }),
        PROD
      )
    ).toEqual({ ok: true })
  })

  it("cookie 正确但跨源或缺 Origin 拒绝(防 CSWSH)", () => {
    expect(
      authorizeLiveUpgrade(
        URL_,
        headers({ cookie: "admin_token=secret", origin: "http://evil.test" }),
        PROD
      )
    ).toMatchObject({ ok: false, status: 403 })
    expect(
      authorizeLiveUpgrade(
        URL_,
        headers({ cookie: "admin_token=secret" }),
        PROD
      ).ok
    ).toBe(false)
  })

  it("x-admin-token 正确无 Origin 放行", () => {
    expect(
      authorizeLiveUpgrade(URL_, headers({ "x-admin-token": "secret" }), PROD)
    ).toEqual({ ok: true })
  })

  it("token 错误或缺失返回 401", () => {
    const cases: Record<string, string>[] = [
      {},
      { cookie: "admin_token=wrong", origin: "http://admin.local:3000" },
      { "x-admin-token": "wrong" },
    ]
    for (const h of cases) {
      expect(authorizeLiveUpgrade(URL_, headers(h), PROD)).toMatchObject({
        ok: false,
        status: 401,
      })
    }
  })

  it("TRUST_PROXY 下按 x-forwarded-host/proto 判同源", () => {
    expect(
      authorizeLiveUpgrade(
        URL_,
        headers({
          cookie: "admin_token=secret",
          origin: "https://admin.example.com",
          "x-forwarded-host": "admin.example.com",
          "x-forwarded-proto": "https",
        }),
        { ...PROD, TRUST_PROXY: "true" }
      )
    ).toEqual({ ok: true })
  })
})

describe("isLiveUpgradePath", () => {
  it("只认 /api/live(忽略 query)", () => {
    expect(isLiveUpgradePath("/api/live")).toBe(true)
    expect(isLiveUpgradePath("/api/live?x=1")).toBe(true)
    expect(isLiveUpgradePath("/api/live/x")).toBe(false)
    expect(isLiveUpgradePath("/_next/webpack-hmr")).toBe(false)
    expect(isLiveUpgradePath(undefined)).toBe(false)
  })
})

describe("requestUrlOf", () => {
  const plain = { url: "/api/live", socket: {} } as Parameters<
    typeof requestUrlOf
  >[0]

  it("反代终结 TLS 时按 x-forwarded-proto 判 https,同源 cookie 握手放行", () => {
    const h = new Headers({
      host: "kf.example.com",
      "x-forwarded-proto": "https",
      origin: "https://kf.example.com",
      cookie: "admin_token=secret",
    })
    const url = requestUrlOf(plain, h)
    expect(url).toBe("https://kf.example.com/api/live")
    expect(authorizeLiveUpgrade(url, h, PROD)).toEqual({ ok: true })
  })

  it("无转发头的明文连接仍是 http", () => {
    const h = new Headers({ host: "admin.local:3000" })
    expect(requestUrlOf(plain, h)).toBe("http://admin.local:3000/api/live")
  })
})
