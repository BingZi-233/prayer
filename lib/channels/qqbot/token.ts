const TOKEN_URL = "https://api.bot.qq.com/app/getAppAccessToken"
const DEFAULT_EXPIRES_SEC = 7200
const DEFAULT_REFRESH_MARGIN_SEC = 60

export interface TokenManagerOpts {
  appId: string
  clientSecret: string
  fetchFn?: typeof fetch
  now?: () => number
  /** 到期前多少秒刷新；默认 60。 */
  refreshMarginSec?: number
  tokenUrl?: string
}

interface CachedToken {
  token: string
  expiresAtMs: number
}

/**
 * QQ 官方机器人 access_token 缓存。
 * 到期前约 60 秒刷新；并发调用共享同一次在飞请求。
 */
export class TokenManager {
  private cached?: CachedToken
  private inflight?: Promise<string>
  private readonly fetchFn: typeof fetch
  private readonly now: () => number
  private readonly refreshMarginMs: number
  private readonly tokenUrl: string

  constructor(private readonly opts: TokenManagerOpts) {
    this.fetchFn = opts.fetchFn ?? fetch
    this.now = opts.now ?? (() => Date.now())
    this.refreshMarginMs =
      (opts.refreshMarginSec ?? DEFAULT_REFRESH_MARGIN_SEC) * 1000
    this.tokenUrl = opts.tokenUrl ?? TOKEN_URL
  }

  async getToken(): Promise<string> {
    const now = this.now()
    if (this.cached && now < this.cached.expiresAtMs - this.refreshMarginMs) {
      return this.cached.token
    }
    if (this.inflight) return this.inflight
    this.inflight = this.refresh().finally(() => {
      this.inflight = undefined
    })
    return this.inflight
  }

  private async refresh(): Promise<string> {
    const res = await this.fetchFn(this.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appId: this.opts.appId,
        clientSecret: this.opts.clientSecret,
      }),
    })

    let body: {
      access_token?: unknown
      expires_in?: unknown
      code?: unknown
      message?: unknown
    } = {}
    try {
      body = (await res.json()) as typeof body
    } catch {
      if (!res.ok) throw new Error(`qqbot token HTTP ${res.status}`)
      throw new Error("qqbot token 响应不是 JSON")
    }

    const code = body.code
    if (code !== undefined && code !== null && Number(code) !== 0) {
      const hint =
        typeof body.message === "string" && body.message
          ? ` ${body.message}`
          : ""
      throw new Error(`qqbot token 失败 code=${code}${hint}`)
    }
    if (!res.ok) {
      throw new Error(`qqbot token HTTP ${res.status}`)
    }

    const token =
      typeof body.access_token === "string" ? body.access_token.trim() : ""
    if (!token) throw new Error("qqbot token 响应缺少 access_token")

    const expiresIn = Number(body.expires_in)
    const ttlSec =
      Number.isFinite(expiresIn) && expiresIn > 0
        ? expiresIn
        : DEFAULT_EXPIRES_SEC
    this.cached = {
      token,
      expiresAtMs: this.now() + ttlSec * 1000,
    }
    return token
  }
}
