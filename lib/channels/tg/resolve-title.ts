import { Bot } from "grammy"

/**
 * 直连 Bot API 查 chat 标题。
 * 给 /api/chats/names 在通道未注册或 HMR 后实例过旧时兜底；
 * 运行中的 TelegramChannel.resolveChatTitle 走注入的 api。
 */
export async function fetchTelegramChatTitle(
  token: string,
  chatId: string
): Promise<string | undefined> {
  const tok = token.trim()
  if (!tok || !chatId.trim()) return undefined
  try {
    const bot = new Bot(tok)
    const c = await bot.api.getChat(chatId)
    const title = "title" in c && c.title ? String(c.title).trim() : ""
    return title || undefined
  } catch {
    return undefined
  }
}
