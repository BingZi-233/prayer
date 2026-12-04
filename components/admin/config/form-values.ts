import type { ChannelId, ChatRef } from "@/lib/core/chat/types"
import { parseChannelChatId } from "@/lib/core/chat/channel-meta"
import { excludeAdminSurface } from "@/lib/core/config/chats"

export const msToMin = (ms: number) => String(Math.round(ms / 60_000))
export const minToMs = (min: string) => Math.round(Number(min) * 60_000) || 0
export const msToSec = (ms: number) => String(Math.round(ms / 1_000))
export const secToMs = (sec: string) => Math.round(Number(sec) * 1_000) || 0
export const msToHr = (ms: number) => String(Math.round(ms / 3_600_000))
export const hrToMs = (hr: string) => Math.round(Number(hr) * 3_600_000) || 0

export function qqChatIds(chats: ChatRef[]): number[] {
  return chats
    .filter((c) => c.channel === "qq")
    .map((c) => Number(c.chatId))
    .filter((n) => Number.isFinite(n) && n > 0)
}

export function tgChatIds(chats: ChatRef[]): string[] {
  return chats.filter((c) => c.channel === "tg").map((c) => c.chatId)
}

export function withQqChats(chats: ChatRef[], ids: number[]): ChatRef[] {
  return [
    ...chats.filter((c) => c.channel !== "qq"),
    ...ids.map((id) => ({ channel: "qq" as const, chatId: String(id) })),
  ]
}

export function withTgChats(chats: ChatRef[], ids: string[]): ChatRef[] {
  return [
    ...chats.filter((c) => c.channel !== "tg"),
    ...ids.map((id) => ({ channel: "tg" as const, chatId: id })),
  ]
}

/** 展示用：去掉 `g:` 前缀。 */
export function qqbotGroupOpenids(chats: ChatRef[]): string[] {
  return chats
    .filter((c) => c.channel === "qqbot" && c.chatId.startsWith("g:"))
    .map((c) => c.chatId.slice(2))
    .filter(Boolean)
}

export function withQqBotGroups(
  chats: ChatRef[],
  openids: string[]
): ChatRef[] {
  return [
    ...chats.filter((c) => c.channel !== "qqbot"),
    ...openids.map((id) => ({
      channel: "qqbot" as const,
      chatId: `g:${id}`,
    })),
  ]
}

/** 输入 group_openid；允许带或不带 `g:` 前缀，拒绝单聊 `u:`。 */
export function parseQqBotGroupOpenid(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  const id = s.startsWith("g:") ? s.slice(2).trim() : s
  if (!id || id.startsWith("u:")) return null
  return id
}

/** 管理面与生效会话互斥：切换管理面时同步剔除白名单里的同一 chat */
export function withoutAdminChat(
  chats: ChatRef[],
  admin: ChatRef | null
): ChatRef[] {
  if (!admin) return chats
  const id = admin.chatId.trim()
  if (!id) return chats
  return excludeAdminSurface(chats, { ...admin, chatId: id })
}

export function adminQqId(surface: ChatRef | null | undefined): number {
  if (surface?.channel === "qq") {
    const n = Number(surface.chatId)
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  return 0
}

/** 从草稿/批量文本拆出 chat id，按渠道 chatIdFormat 校验 */
export function parseChatIdParts(channel: ChannelId, text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of text.split(/[\s,;]+/)) {
    const id = parseChannelChatId(channel, part)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function mergeTgChats(
  base: string[],
  ...extraTexts: string[]
): string[] {
  const set = new Set((base ?? []).map(String))
  for (const t of extraTexts) {
    for (const id of parseChatIdParts("tg", t)) set.add(id)
  }
  return Array.from(set)
}

export function mergeQqBotGroups(
  base: string[],
  ...extraTexts: string[]
): string[] {
  const set = new Set((base ?? []).map(String))
  for (const t of extraTexts) {
    for (const part of t.split(/[\s,;]+/)) {
      const id = parseQqBotGroupOpenid(part)
      if (id) set.add(id)
    }
  }
  return Array.from(set)
}
