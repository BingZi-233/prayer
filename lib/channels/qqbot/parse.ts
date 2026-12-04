import type { IncomingMessage } from "../../core/chat/events"

const AT_MARK_RE = /<@[^>]+>/g

export function isQqBotGroupChatId(chatId: string): boolean {
  return chatId.startsWith("g:") && chatId.length > 2
}

export function isQqBotC2cChatId(chatId: string): boolean {
  return chatId.startsWith("u:") && chatId.length > 2
}

export function qqbotGroupChatId(groupOpenid: string): string {
  return `g:${groupOpenid}`
}

export function qqbotC2cChatId(userOpenid: string): string {
  return `u:${userOpenid}`
}

export function parseQqBotTarget(
  chatId: string
): { kind: "group" | "c2c"; openid: string } | null {
  if (isQqBotGroupChatId(chatId)) {
    return { kind: "group", openid: chatId.slice(2) }
  }
  if (isQqBotC2cChatId(chatId)) {
    return { kind: "c2c", openid: chatId.slice(2) }
  }
  return null
}

export function stripAtMarks(text: string): string {
  return text.replace(AT_MARK_RE, "").trim()
}

export function normalizeMediaUrl(url: string): string {
  if (url.startsWith("//")) return `https:${url}`
  return url
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null
  return v as Record<string, unknown>
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v)
}

function senderRole(raw: unknown, fallback: string): string {
  return raw === "owner" || raw === "admin" || raw === "member" ? raw : fallback
}

export function collectQqBotImageUrls(d: unknown): string[] {
  const rec = asRecord(d)
  const atts = rec && Array.isArray(rec.attachments) ? rec.attachments : []
  const urls: string[] = []
  for (const item of atts) {
    const a = asRecord(item)
    if (!a) continue
    const ct = str(a.content_type).toLowerCase()
    if (!ct.startsWith("image/")) continue
    const url = str(a.url).trim()
    if (url) urls.push(url)
  }
  return urls
}

function mentionsOf(d: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(d.mentions)
    ? d.mentions
        .map((m) => asRecord(m))
        .filter((m): m is Record<string, unknown> => m != null)
    : []
}

function atListFromMentions(mentions: Record<string, unknown>[]): {
  atList: string[]
  mentionedYou: boolean
} {
  const atList: string[] = []
  let mentionedYou = false
  for (const m of mentions) {
    if (m.is_you === true) mentionedYou = true
    const openid = str(m.member_openid)
    if (openid && m.is_you !== true) atList.push(openid)
  }
  return { atList, mentionedYou }
}

/**
 * QQ 官方网关 DISPATCH → IncomingMessage。
 * 只处理群 AT / 群全量 / 单聊；频道事件与 bot 自身消息返回 null。
 */
export function parseQqBotEvent(t: string, d: unknown): IncomingMessage | null {
  const rec = asRecord(d)
  if (!rec) return null

  const author = asRecord(rec.author)
  if (author?.bot === true) return null

  const messageId = str(rec.id)
  if (!messageId) return null

  const content = str(rec.content)
  const mentions = mentionsOf(rec)
  const { atList, mentionedYou } = atListFromMentions(mentions)

  if (t === "GROUP_AT_MESSAGE_CREATE" || t === "GROUP_MESSAGE_CREATE") {
    const groupOpenid = str(rec.group_openid)
    const memberOpenid = str(author?.member_openid)
    if (!groupOpenid || !memberOpenid) return null
    return {
      channel: "qqbot",
      chatId: qqbotGroupChatId(groupOpenid),
      userId: memberOpenid,
      messageId,
      rawText: stripAtMarks(content),
      atList,
      botMentioned: t === "GROUP_AT_MESSAGE_CREATE" || mentionedYou,
      senderRole: senderRole(author?.member_role, "member"),
    }
  }

  if (t === "C2C_MESSAGE_CREATE") {
    const userOpenid = str(author?.user_openid) || str(author?.id)
    if (!userOpenid) return null
    return {
      channel: "qqbot",
      chatId: qqbotC2cChatId(userOpenid),
      userId: userOpenid,
      messageId,
      rawText: stripAtMarks(content),
      atList,
      botMentioned: true,
      senderRole: "member",
    }
  }

  return null
}
