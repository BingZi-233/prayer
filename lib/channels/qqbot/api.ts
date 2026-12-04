import { redactSensitive } from "../../core/log-context"
import type { TokenManager } from "./token"

export const QQBOT_API_BASE = "https://api.bot.qq.com"
/** 消息被去重：视为已发送成功（outbox 重试幂等）。 */
export const QQBOT_ERR_DEDUPED = 40054005

export type QqBotSendBody = {
  msg_id?: string
  msg_seq?: number
} & (
  | { msg_type: 0; content: string }
  | { msg_type: 2; markdown: { content: string } }
)

export interface QqBotApiOpts {
  token: TokenManager
  appId: string
  fetchFn?: typeof fetch
  baseUrl?: string
}

export class QqBotApiError extends Error {
  readonly errCode?: number
  readonly traceId?: string
  readonly httpStatus: number

  constructor(
    message: string,
    info: { errCode?: number; traceId?: string; httpStatus: number }
  ) {
    super(message)
    this.name = "QqBotApiError"
    this.errCode = info.errCode
    this.traceId = info.traceId
    this.httpStatus = info.httpStatus
  }
}

export class QqBotApi {
  private readonly fetchFn: typeof fetch
  private readonly baseUrl: string

  constructor(private readonly opts: QqBotApiOpts) {
    this.fetchFn = opts.fetchFn ?? fetch
    this.baseUrl = (opts.baseUrl ?? QQBOT_API_BASE).replace(/\/+$/, "")
  }

  async getGateway(): Promise<string> {
    const data = await this.requestJson("GET", "/gateway")
    const url = (data as { url?: unknown }).url
    if (typeof url !== "string" || !url.trim()) {
      throw new Error("qqbot gateway 响应缺少 url")
    }
    return url.trim()
  }

  async sendGroupMessage(
    groupOpenid: string,
    body: QqBotSendBody
  ): Promise<void> {
    await this.send(
      `/v2/groups/${encodeURIComponent(groupOpenid)}/messages`,
      body
    )
  }

  async sendC2CMessage(userOpenid: string, body: QqBotSendBody): Promise<void> {
    await this.send(
      `/v2/users/${encodeURIComponent(userOpenid)}/messages`,
      body
    )
  }

  private async send(path: string, body: QqBotSendBody): Promise<void> {
    try {
      await this.requestJson("POST", path, body)
    } catch (err) {
      if (err instanceof QqBotApiError && err.errCode === QQBOT_ERR_DEDUPED) {
        return
      }
      throw err
    }
  }

  private async requestJson(
    method: string,
    path: string,
    body?: unknown
  ): Promise<Record<string, unknown>> {
    const token = await this.opts.token.getToken()
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `QQBot ${token}`,
        "X-Union-Appid": this.opts.appId,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    const text = await res.text()
    let parsed: Record<string, unknown> = {}
    if (text) {
      try {
        const v = JSON.parse(text) as unknown
        if (v && typeof v === "object" && !Array.isArray(v)) {
          parsed = v as Record<string, unknown>
        }
      } catch {
        if (!res.ok) {
          throw new QqBotApiError(`qqbot API HTTP ${res.status}`, {
            httpStatus: res.status,
          })
        }
        throw new QqBotApiError("qqbot API 响应不是 JSON", {
          httpStatus: res.status,
        })
      }
    }

    const errCodeRaw = parsed.err_code
    const errCode =
      errCodeRaw === undefined || errCodeRaw === null
        ? undefined
        : Number(errCodeRaw)
    const traceId =
      typeof parsed.trace_id === "string" ? parsed.trace_id : undefined
    const failed =
      !res.ok ||
      (errCode !== undefined && Number.isFinite(errCode) && errCode !== 0)
    if (failed) {
      const hint =
        typeof parsed.message === "string" && parsed.message
          ? ` ${parsed.message}`
          : ""
      const codePart =
        errCode !== undefined && Number.isFinite(errCode)
          ? ` err_code=${errCode}`
          : ""
      const tracePart = traceId ? ` trace_id=${traceId}` : ""
      throw new QqBotApiError(
        redactSensitive(
          `qqbot API 失败 HTTP ${res.status}${codePart}${tracePart}${hint}`
        ),
        {
          errCode: Number.isFinite(errCode) ? errCode : undefined,
          traceId,
          httpStatus: res.status,
        }
      )
    }
    return parsed
  }
}
