import { CHANNEL_META } from "./channel-meta.ts"
import type { ChannelId } from "./types"

/**
 * 渠道的短显示名(徽标/状态栏用)。文案出自 CHANNEL_META.label。
 * 管理面下拉全称用 CHANNEL_META.adminLabel，与短名分开。
 */
export function channelLabel(channel: ChannelId): string {
  return CHANNEL_META[channel]?.label ?? channel.toUpperCase()
}
