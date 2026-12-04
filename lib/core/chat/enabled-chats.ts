import type { ChannelId, ChatRef } from "./types"
import { makeChatRef } from "./ids"
import type { AppConfig, GroupPolicy } from "../config/schema"

export type { ChatRef }

/** policy / 游标 key：`${channel}:${chatId}` */
export function policyKey(channel: ChannelId, chatId: string): string {
  return makeChatRef(channel, chatId)
}

/**
 * 写群策略时要一并清掉的历史裸键。
 * 仅 QQ 且 chatId 非空（与读路径一样不校验是否数字）。
 */
export function legacyPolicyKeyToClear(
  channel: ChannelId,
  chatId: string
): string | null {
  if (channel === "qq" && chatId) return chatId
  return null
}

/**
 * 把存量 groupPolicies 键收成列表用的 key。
 * 含 ":" 原样保留；否则仅纯数字 `/^\d+$/` 视为 QQ 裸群号；
 * 负数及其它裸键丢弃（列表比读/写更严，保持原行为）。
 */
export function canonicalizePolicyKey(key: string): string | null {
  if (key.includes(":")) return key
  if (/^\d+$/.test(key)) return policyKey("qq", key)
  return null
}

/**
 * 把列表里的策略/活动键拆成 channel+chatId。
 * 第一个冒号下标 > 0 才切分；否则整段当 QQ。
 */
export function parsePolicyKey(key: string): {
  channel: ChannelId
  chatId: string
} {
  const i = key.indexOf(":")
  return {
    channel: (i > 0 ? key.slice(0, i) : "qq") as ChannelId,
    chatId: i > 0 ? key.slice(i + 1) : key,
  }
}

/** 生效会话配置源（chat-ref 列表 + 通道级开关） */
export interface EnablementConfig {
  enabledChats?: ChatRef[]
  /** QQ 官方机器人单聊（chatId `u:`）是否放行；缺省关闭。 */
  qqbotC2cEnabled?: boolean
}

/** QQ 官方机器人单聊 chatId（`u:<user_openid>`） */
export function isQqBotC2cChat(chatId: string): boolean {
  return chatId.startsWith("u:")
}

/**
 * 汇总已生效会话。
 * 缺省 / 非数组 → []。
 */
export function listEnabledChats(cfg: EnablementConfig): ChatRef[] {
  return Array.isArray(cfg.enabledChats) ? cfg.enabledChats : []
}

/** 某通道会话是否在白名单 */
export function isChatEnabled(
  cfg: EnablementConfig,
  channel: ChannelId,
  chatId: string
): boolean {
  if (channel === "qqbot" && isQqBotC2cChat(chatId)) {
    return !!cfg.qqbotC2cEnabled
  }
  const list = listEnabledChats(cfg)
  return list.some((c) => c.channel === channel && c.chatId === chatId)
}

/**
 * 解析管理侧通知面（admin surface）。
 * - 显式 `adminSurface`（含 null）直接用
 * - 否则 null
 */
export function resolveAdminSurface(cfg: {
  adminSurface?: ChatRef | null
}): ChatRef | null {
  if (cfg.adminSurface === undefined) return null
  return cfg.adminSurface
}

/** 是否为配置的管理面会话（管理命令 / 跳过缓冲） */
export function isAdminSurface(
  surface: ChatRef | null | undefined,
  channel: ChannelId,
  chatId: string
): boolean {
  return !!surface && surface.channel === channel && surface.chatId === chatId
}

/**
 * 读群/会话策略：优先 `channel:chatId`，
 * QQ 兼容旧库裸 chatId（群号字符串）键。
 */
export function getGroupPolicy(
  cfg:
    | Pick<AppConfig, "groupPolicies">
    | { groupPolicies: Record<string, GroupPolicy> },
  channel: ChannelId,
  chatId: string
): GroupPolicy | undefined {
  const policies = cfg.groupPolicies
  const keyed = policies[policyKey(channel, chatId)]
  if (keyed !== undefined) return keyed
  // legacy：仅 QQ 裸群号键
  if (channel === "qq") return policies[chatId]
  return undefined
}

/** 从完整 AppConfig 一次解析 agent 装配用的生效会话 + 管理面 */
export function resolveRuntimeChatConfig(cfg: AppConfig): {
  enabledChats: ChatRef[]
  adminSurface: ChatRef | null
  qqbotC2cEnabled: boolean
} {
  return {
    enabledChats: listEnabledChats(cfg),
    adminSurface: resolveAdminSurface(cfg),
    qqbotC2cEnabled: !!cfg.qqbotC2cEnabled,
  }
}
