import { bus, emitErrorSafely } from "../../core/bus"
import type {
  ActionSend,
  ImageInput,
  IncomingMessage,
} from "../../core/chat/events"
import type {
  Channel,
  ChannelCapabilities,
  ChannelStatus,
} from "../../core/chat/types"
import { errorMessage } from "../../core/log-context"
import { logger } from "../../core/logger"
import {
  fetchImageBase64,
  type FetchImageBase64Opts,
  type ImageData,
} from "../qq/media"
import { QqBotApi, QqBotApiError, type QqBotSendBody } from "./api"
import { markdownToPlain, toQqMarkdown } from "./format"
import {
  QqBotGateway,
  type QqBotStats,
  type QqBotWebSocketCtor,
} from "./gateway"
import {
  collectQqBotImageUrls,
  normalizeMediaUrl,
  parseQqBotEvent,
  parseQqBotTarget,
} from "./parse"
import { TokenManager } from "./token"

export interface QqBotChannelOpts {
  appId: string
  appSecret: string
  bypassEnabled?: boolean
  onStatus?: (connected: boolean) => void
  fetchFn?: typeof fetch
  WebSocketCtor?: QqBotWebSocketCtor
  downloadImage?: (
    url: string,
    opts?: FetchImageBase64Opts
  ) => Promise<ImageData>
  token?: TokenManager
  api?: QqBotApi
  gateway?: QqBotGateway
}

/**
 * 把网关统计拼成人可读的 detail 串。
 */
export function formatQqBotDetail(
  stats: QqBotStats,
  now: number = Date.now()
): string | undefined {
  const parts: string[] = []
  if (stats.lastRxAt != null) {
    parts.push(`rx=${Math.round((now - stats.lastRxAt) / 1000)}s ago`)
  }
  if (stats.reconnects > 0) {
    parts.push(`reconnects=${stats.reconnects}`)
  }
  if (stats.staleReconnects > 0) {
    parts.push(`stale-reconnects=${stats.staleReconnects}`)
  }
  if ((stats.connectionErrors ?? 0) > 0) {
    parts.push(`connection-errors=${stats.connectionErrors}`)
  }
  if (stats.sessionId) {
    parts.push(stats.resumed ? "session=resume" : "session=identify")
  }
  return parts.length > 0 ? parts.join(" ") : undefined
}

/**
 * QQ 官方机器人通道：OpenAPI v2 + 网关 WS。只做群聊与单聊，不做频道。
 */
export class QqBotChannel implements Channel {
  readonly id = "qqbot" as const
  readonly capabilities: ChannelCapabilities

  private readonly token: TokenManager
  private readonly api: QqBotApi
  private readonly gateway: QqBotGateway
  private readonly downloadImage: (
    url: string,
    opts?: FetchImageBase64Opts
  ) => Promise<ImageData>
  private readonly bypassEnabled: boolean
  private readonly fetchFn?: typeof fetch
  private stopped = true
  private lastError?: string
  private startGen = 0
  private readonly seenChats = new Set<string>()

  constructor(opts: QqBotChannelOpts) {
    this.bypassEnabled = !!opts.bypassEnabled
    this.capabilities = {
      canNotifyOwnAdminSurface: false,
      supportsAdminCommands: false,
      supportsMemberList: false,
      supportsGroupList: false,
      supportsMediaDownload: true,
      supportsBypassPipeline: this.bypassEnabled,
    }
    this.fetchFn = opts.fetchFn
    this.token =
      opts.token ??
      new TokenManager({
        appId: opts.appId,
        clientSecret: opts.appSecret,
        fetchFn: opts.fetchFn,
      })
    this.api =
      opts.api ??
      new QqBotApi({
        token: this.token,
        appId: opts.appId,
        fetchFn: opts.fetchFn,
      })
    this.downloadImage = opts.downloadImage ?? fetchImageBase64
    this.gateway =
      opts.gateway ??
      new QqBotGateway({
        getToken: () => this.token.getToken(),
        getGatewayUrl: () => this.api.getGateway(),
        WebSocketCtor: opts.WebSocketCtor,
        onStatus: opts.onStatus,
        onDispatch: (evt) => this.handleDispatch(evt.t, evt.d),
      })
  }

  async start(): Promise<void> {
    this.stopped = false
    this.lastError = undefined
    this.startGen++
    await this.gateway.start()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.startGen++
    await this.gateway.stop()
  }

  isConnected(): boolean {
    return this.gateway.isConnected()
  }

  status(): ChannelStatus {
    const stats = this.gateway.stats()
    return {
      id: this.id,
      connected: this.isConnected(),
      lastError: this.lastError ?? stats.lastError,
      detail: formatQqBotDetail(stats),
    }
  }

  setLastError(err: string): void {
    this.lastError = err
  }

  async send(action: ActionSend): Promise<void> {
    if (action.channel !== "qqbot") return
    const target = parseQqBotTarget(action.chatId)
    if (!target) {
      throw new Error(`qqbot 无法识别 chatId: ${action.chatId}`)
    }
    const reply = action.replyToId
      ? { msg_id: action.replyToId, msg_seq: (action.chunkIndex ?? 0) + 1 }
      : {}
    const sendTo = (body: QqBotSendBody) =>
      target.kind === "group"
        ? this.api.sendGroupMessage(target.openid, body)
        : this.api.sendC2CMessage(target.openid, body)
    try {
      await sendTo({
        ...reply,
        msg_type: 2,
        markdown: { content: toQqMarkdown(action.text) },
      })
    } catch (err) {
      // 仅平台明确拒收(业务错误码)才退纯文本;网络/5xx 交给 outbox 重试
      if (!(err instanceof QqBotApiError) || err.errCode === undefined) {
        throw err
      }
      logger.warn(`[qqbot] Markdown 发送被拒,改发纯文本: ${err.message}`, {
        scope: "qqbot.send",
      })
      await sendTo({
        ...reply,
        msg_type: 0,
        content: markdownToPlain(action.text),
      })
    }
  }

  isBypassEnabled(chatId: string): boolean {
    if (!chatId.startsWith("g:")) return false
    return this.bypassEnabled
  }

  private handleDispatch(t: string, d: unknown): void {
    if (this.stopped) return
    const parsed = parseQqBotEvent(t, d)
    if (!parsed) {
      logger.info(`[qqbot] 忽略事件 t=${t}`, { scope: "qqbot.dispatch" })
      return
    }
    // 官方平台只给 openid 不给群号;首见会话打一次 chatId,供填生效列表
    if (!this.seenChats.has(parsed.chatId)) {
      this.seenChats.add(parsed.chatId)
      logger.info(
        `[qqbot] 首次收到会话 chatId=${parsed.chatId} t=${t}(生效列表需填此值)`,
        { scope: "qqbot.dispatch" }
      )
    }
    const gen = this.startGen
    const urls = collectQqBotImageUrls(d)
    void this.enrichAndEmit(parsed, urls, gen)
  }

  private async enrichAndEmit(
    msg: IncomingMessage,
    urls: string[],
    gen: number
  ): Promise<void> {
    let images: ImageInput[] | undefined
    if (urls.length > 0) {
      images = await this.downloadAll(urls)
    }
    if (this.stopped || gen !== this.startGen) return
    bus.emit("message.received", images?.length ? { ...msg, images } : msg)
  }

  private async downloadAll(urls: string[]): Promise<ImageInput[]> {
    const settled = await Promise.allSettled(
      urls.map((url) =>
        this.downloadImage(normalizeMediaUrl(url), { fetchFn: this.fetchFn })
      )
    )
    const images: ImageInput[] = []
    for (const r of settled) {
      if (r.status === "fulfilled") {
        images.push({ data: r.value.data, mediaType: r.value.mediaType })
        continue
      }
      logger.warn(`[qqbot] 跳过下载失败图片: ${errorMessage(r.reason)}`, {
        scope: "qqbot.media",
      })
      emitErrorSafely({
        scope: "qqbot.media",
        err: r.reason,
        channel: "qqbot",
        userVisible: false,
      })
    }
    return images
  }
}

export { QqBotApi, QqBotApiError } from "./api"
export { TokenManager } from "./token"
export { QqBotGateway } from "./gateway"
export { parseQqBotEvent } from "./parse"
