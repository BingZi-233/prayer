import { CHANNEL_IDS, type ChannelId } from "./types.ts"
import type { AppConfig } from "../config/schema"

/**
 * 渠道元数据：展示名、密钥字段、env 键、chatId 格式、就绪判定的单一事实源。
 * 纯数据（可含纯函数），不引 fs / grammy / OneBot / lib/channels。
 *
 * 新渠道仍需：登记 AppConfig 凭证字段 + factory `create()` + 自有 UI。
 */
export type ChannelSecretField =
  "onebotAccessToken" | "telegramBotToken" | "qqbotAppSecret"

export type ChatIdFormat = {
  /** uint = 正整数串（QQ 群号）；raw = 非空字符串原样（TG 可负） */
  kind: "uint" | "raw"
}

export interface ChannelMeta {
  /** 徽标 / 状态栏短名 */
  label: string
  /** 管理面下拉全称 */
  adminLabel: string
  /** 状态页通道卡 hint */
  statusHint: string
  channelEnabled: (cfg: AppConfig) => boolean
  credentialConfigured: (cfg: AppConfig) => boolean
  secretFields: readonly ChannelSecretField[]
  envSeed: (env: Record<string, string | undefined>) => Partial<AppConfig>
  chatIdFormat: ChatIdFormat
}

export const CHANNEL_META: { [K in ChannelId]: ChannelMeta } = {
  qq: {
    label: "QQ",
    adminLabel: "QQ",
    statusHint: "NapCat 正向 WebSocket 连接。",
    channelEnabled: (cfg) => cfg.qqEnabled !== false,
    credentialConfigured: (cfg) => !!cfg.onebotWsUrl?.trim(),
    secretFields: ["onebotAccessToken"],
    envSeed: (env) => {
      const out: Partial<AppConfig> = {}
      if (env.ONEBOT_WS_URL !== undefined) out.onebotWsUrl = env.ONEBOT_WS_URL
      if (env.ONEBOT_ACCESS_TOKEN !== undefined)
        out.onebotAccessToken = env.ONEBOT_ACCESS_TOKEN
      return out
    },
    chatIdFormat: { kind: "uint" },
  },
  tg: {
    label: "TG",
    adminLabel: "Telegram",
    statusHint: "Telegram 长轮询通道,未配置则不启动。",
    channelEnabled: (cfg) => cfg.tgEnabled !== false,
    credentialConfigured: (cfg) => !!cfg.telegramBotToken?.trim(),
    secretFields: ["telegramBotToken"],
    envSeed: (env) => {
      const out: Partial<AppConfig> = {}
      if (env.TELEGRAM_BOT_TOKEN !== undefined)
        out.telegramBotToken = env.TELEGRAM_BOT_TOKEN
      return out
    },
    chatIdFormat: { kind: "raw" },
  },
  qqbot: {
    label: "QQBot",
    adminLabel: "QQ 官方机器人",
    statusHint: "QQ 开放平台官方 API(群聊 + 单聊),WebSocket 网关。",
    channelEnabled: (cfg) => cfg.qqbotEnabled !== false,
    credentialConfigured: (cfg) =>
      !!cfg.qqbotAppId?.trim() && !!cfg.qqbotAppSecret?.trim(),
    secretFields: ["qqbotAppSecret"],
    envSeed: (env) => {
      const out: Partial<AppConfig> = {}
      if (env.QQBOT_APP_ID !== undefined) out.qqbotAppId = env.QQBOT_APP_ID
      if (env.QQBOT_APP_SECRET !== undefined)
        out.qqbotAppSecret = env.QQBOT_APP_SECRET
      if (env.QQBOT_C2C_ENABLED !== undefined)
        out.qqbotC2cEnabled = env.QQBOT_C2C_ENABLED === "true"
      return out
    },
    chatIdFormat: { kind: "raw" },
  },
}

/** 已下线但仍需识别的历史 source / 日志前缀，避免存量行变 null。 */
export const HISTORICAL_CHANNEL_PREFIXES: readonly string[] = [
  ...CHANNEL_IDS,
  "discord",
]

export function isChannelStartable(id: ChannelId, cfg: AppConfig): boolean {
  const meta = CHANNEL_META[id]
  return meta.channelEnabled(cfg) && meta.credentialConfigured(cfg)
}

export function isLiveChannelId(v: unknown): v is ChannelId {
  return typeof v === "string" && (CHANNEL_IDS as readonly string[]).includes(v)
}

export function isHistoricalChannelPrefix(v: unknown): v is string {
  return (
    typeof v === "string" &&
    (HISTORICAL_CHANNEL_PREFIXES as readonly string[]).includes(v)
  )
}

export function allChannelSecretFields(): ChannelSecretField[] {
  const out: ChannelSecretField[] = []
  const seen = new Set<ChannelSecretField>()
  for (const id of CHANNEL_IDS) {
    for (const field of CHANNEL_META[id].secretFields) {
      if (seen.has(field)) continue
      seen.add(field)
      out.push(field)
    }
  }
  return out
}

/** 合并各渠道 envSeed；缺省键不出现，由调用方保留 schema 默认值。 */
export function seedChannelEnv(
  env: Record<string, string | undefined>
): Partial<AppConfig> {
  const out: Partial<AppConfig> = {}
  for (const id of CHANNEL_IDS) {
    Object.assign(out, CHANNEL_META[id].envSeed(env))
  }
  return out
}

export function parseChannelChatId(
  channel: ChannelId,
  raw: string
): string | null {
  const s = raw.trim()
  if (!s) return null
  if (CHANNEL_META[channel].chatIdFormat.kind === "uint") {
    if (!/^\d+$/.test(s)) return null
    const n = Number(s)
    return Number.isFinite(n) && n > 0 ? s : null
  }
  return s
}

export function isValidChannelChatId(
  channel: ChannelId,
  chatId: string
): boolean {
  return parseChannelChatId(channel, chatId) === chatId
}
