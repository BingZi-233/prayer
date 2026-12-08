import type { IncomingMessage } from "../../core/chat/events"

/** atList 是否命中 bot 或任一额外监听 QQ(字符串 id) */
export function isAtTrigger(
  atList: string[],
  botQQ: string,
  extraAtQQs: string[] = []
): boolean {
  if (Number(botQQ) > 0 && atList.includes(botQQ)) return true
  if (botQQ && Number.isNaN(Number(botQQ)) && atList.includes(botQQ))
    return true
  for (const qq of extraAtQQs) {
    if (Number(qq) > 0 && atList.includes(qq)) return true
  }
  return false
}

/**
 * 跨渠道机器人自回声判定:
 * 优先使用通道适配器标记的 msg.isSelf；QQ OneBot 回退比对 botQQ(仅当 botQQ > 0 且渠道为 qq)，
 * 避免在 Telegram / QQBot 上误拿 botQQ(可能为 0)与异构 userId 比对。
 */
export function isSelfMessage(msg: IncomingMessage, botQQStr: string): boolean {
  if (msg.isSelf) return true
  if (msg.channel === "qq" && Number(botQQStr) > 0 && msg.userId === botQQStr) {
    return true
  }
  return false
}

/** 发送者是否为群主或管理员(用于反思沉淀及人工接待活跃续期)。 */
export function isAdminSenderRole(senderRole?: string | null): boolean {
  return senderRole === "owner" || senderRole === "admin"
}

/**
 * 入站消息是否触发主链路客服应答:
 * 1. 用户直接“引用/回复”了机器人消息(repliedToBot 或 OneBot quotedUserId 命中 bot)
 * 2. 通道明确标记了 botMentioned(如 TG @mention / text_mention / `/cmd@bot`、QQBot 群@或单聊)
 * 3. OneBot atList 命中 botQQ 或 extraAtQQs
 */
export function isMessageTriggered(
  msg: IncomingMessage,
  botQQStr: string,
  extraAtQQs: string[] = []
): boolean {
  if (msg.repliedToBot === true) return true
  if (
    msg.quotedUserId &&
    isAtTrigger([msg.quotedUserId], botQQStr, extraAtQQs)
  ) {
    return true
  }
  if (msg.botMentioned !== undefined) return msg.botMentioned
  return isAtTrigger(msg.atList, botQQStr, extraAtQQs)
}
