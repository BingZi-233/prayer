import type { AppConfig } from "../core/config-store"
import type { Repo } from "../core/db/repo"
import { CHANNEL_META } from "../core/chat/channel-meta"
import type { Channel, ChannelId } from "../core/chat/types"
import { QqChannel } from "./qq"
import { QqBotChannel } from "./qqbot"
import { TelegramChannel } from "./tg/client"

/**
 * 通道工厂上下文：配置 + 可选依赖注入（offset 持久化、状态回调、测试替身）。
 */
export interface ChannelFactoryContext {
  cfg: AppConfig
  repo: Repo
  /** 各通道 connected 回调 */
  onStatus?: Partial<Record<ChannelId, (connected: boolean) => void>>
  /**
   * 单测 / RuntimeBuilders 覆盖：按 id 替换默认构造。
   * 返回 null = 该通道不注册（与「配置缺失」同语义）。
   * 覆盖仍受 credentialConfigured 门禁：无凭证时不会调用。
   */
  overrides?: Partial<
    Record<ChannelId, (ctx: ChannelFactoryContext) => Channel | null>
  >
}

export interface ChannelFactoryEntry {
  id: ChannelId
  /**
   * 根据配置决定是否创建通道。
   * null = 本通道未配置 / 不启用，不 register。
   */
  create: (ctx: ChannelFactoryContext) => Channel | null
}

function gatedCreate(
  id: ChannelId,
  construct: (ctx: ChannelFactoryContext) => Channel
): ChannelFactoryEntry {
  return {
    id,
    create(ctx) {
      if (!CHANNEL_META[id].credentialConfigured(ctx.cfg)) return null
      const override = ctx.overrides?.[id]
      if (override) return override(ctx)
      return construct(ctx)
    },
  }
}

/** 默认工厂表：加通道 = 加一行 + 实现 adapter */
export const DEFAULT_CHANNEL_FACTORIES: ChannelFactoryEntry[] = [
  gatedCreate("qq", (ctx) => {
    const url = ctx.cfg.onebotWsUrl.trim()
    return new QqChannel(
      url,
      ctx.cfg.onebotAccessToken || undefined,
      ctx.onStatus?.qq
    )
  }),
  gatedCreate("tg", (ctx) => {
    const token = ctx.cfg.telegramBotToken.trim()
    const { repo } = ctx
    return new TelegramChannel(token, {
      getOffset: () => Number(repo.getConfigRow("tg:update_offset") ?? "0"),
      setOffset: (n) => repo.setConfigRow("tg:update_offset", String(n)),
      onStatus: ctx.onStatus?.tg,
    })
  }),
  gatedCreate("qqbot", (ctx) => {
    return new QqBotChannel({
      appId: ctx.cfg.qqbotAppId?.trim() ?? "",
      appSecret: ctx.cfg.qqbotAppSecret?.trim() ?? "",
      bypassEnabled: !!ctx.cfg.qqbotBypassEnabled,
      onStatus: ctx.onStatus?.qqbot,
    })
  }),
]

/**
 * 按工厂表创建已配置通道列表。
 * 顺序稳定；仅返回非 null 的 Channel。
 */
export function createChannels(
  ctx: ChannelFactoryContext,
  factories: ChannelFactoryEntry[] = DEFAULT_CHANNEL_FACTORIES
): Channel[] {
  const out: Channel[] = []
  for (const entry of factories) {
    try {
      const ch = entry.create(ctx)
      if (ch) out.push(ch)
    } catch (err) {
      // 构造失败向上抛，由 runtime start 捕获并 teardown
      throw err
    }
  }
  return out
}
