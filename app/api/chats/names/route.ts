import { NextResponse } from "next/server"
import { getAppContext } from "@/lib/core/app-context"
import { getRuntime } from "@/lib/runtime"
import { getNameCache, type ChatNameRow } from "@/lib/core/chat/name-cache"
import { CHANNEL_IDS, type ChannelId } from "@/lib/core/chat/types"
import { fetchTelegramChatTitle } from "@/lib/channels/tg/resolve-title"
import { fail, ok, safeApiError } from "@/lib/core/api"

export type ChatNameDto = {
  channel: ChannelId
  chatId: string
  name: string
}

function refKey(channel: ChannelId, chatId: string): string {
  return `${channel}:${chatId}`
}

/**
 * 多通道群/会话显示名。
 * 遍历实现 listChats / resolveChatTitle 的渠道；TG 通道缺失时直连 Bot API 兜底。
 * 返回 { channel, chatId, name }。
 */
export async function GET(): Promise<NextResponse> {
  try {
    const cache = getNameCache()
    const { cfg } = getAppContext()
    const runtime = getRuntime()
    const byRef = new Map<string, ChatNameDto>()

    const add = (channel: ChannelId, chatId: string, name: string) => {
      const id = chatId.trim()
      if (!id) return
      byRef.set(refKey(channel, id), {
        channel,
        chatId: id,
        name: name || id,
      })
    }

    for (const r of cache.listCachedChatNames()) {
      add(r.channel, r.chatId, r.chatName)
    }

    for (const id of CHANNEL_IDS) {
      if (id === "qq") {
        let qqList = cache.getGroupsList()
        if (!qqList) {
          const chats = await runtime.getGroups("qq")
          if (Array.isArray(chats)) {
            const rows: ChatNameRow[] = []
            for (const c of chats) {
              const groupId = Number(c.id)
              if (!Number.isFinite(groupId) || groupId <= 0) continue
              rows.push({
                channel: "qq",
                chatId: String(groupId),
                chatName: String(c.name ?? c.id),
              })
            }
            qqList = rows
            cache.setGroupsList(qqList)
          }
        }
        if (qqList) {
          for (const g of qqList) add(g.channel, g.chatId, g.chatName)
        }
        continue
      }

      const chats = await runtime.getGroups(id)
      if (!Array.isArray(chats)) continue
      for (const c of chats) add(id, c.id, c.name)
    }

    for (const c of cfg.enabledChats) {
      const existing = byRef.get(refKey(c.channel, c.chatId))
      if (
        existing &&
        existing.name !== c.chatId &&
        existing.name !== String(Number(c.chatId))
      ) {
        continue
      }
      const title = await resolveChatTitle(
        c.channel,
        c.chatId,
        cache,
        cfg.telegramBotToken
      )
      add(c.channel, c.chatId, title ?? c.chatId)
    }

    const rows = [...byRef.values()].sort(
      (a, b) =>
        a.channel.localeCompare(b.channel) || a.chatId.localeCompare(b.chatId)
    )

    return NextResponse.json(ok(rows))
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}

async function resolveChatTitle(
  channel: ChannelId,
  chatId: string,
  cache: ReturnType<typeof getNameCache>,
  telegramBotToken: string | undefined
): Promise<string | undefined> {
  const hit = cache.getChatName(channel, chatId)
  if (hit) return hit

  const ch = getRuntime().getChannel(channel)
  if (ch?.resolveChatTitle) {
    const t = await ch.resolveChatTitle(chatId)
    if (t) return t
  }

  if (channel !== "tg") return undefined
  const tok = telegramBotToken?.trim()
  if (!tok) return undefined
  const title = await fetchTelegramChatTitle(tok, chatId)
  if (title) cache.setChatName("tg", chatId, title)
  return title
}
