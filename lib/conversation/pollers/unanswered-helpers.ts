import { bus } from "../../core/bus"
import type { ChannelId } from "../../core/chat/types"
import type { MemberMessage } from "../../core/db/models"
import { PROACTIVE_SUFFIX } from "../../model/prompt"

export interface UserBand {
  text: string
  lastText: string
  questionTs: number
  messageId: string | null
  rowId: number
}

/** 每用户取 band 内最新一条为代表,前文多句升序拼进 text 作上下文。 */
export function groupByUser(
  rows: ReadonlyArray<
    Pick<MemberMessage, "userId" | "text" | "createdAt" | "messageId" | "id">
  >
): Map<string, UserBand> {
  const byUser = new Map<string, UserBand>()
  for (const r of rows) {
    const prev = byUser.get(r.userId)
    byUser.set(r.userId, {
      text: prev ? `${prev.text}\n${r.text}` : r.text,
      lastText: r.text,
      questionTs: r.createdAt,
      messageId: r.messageId, // 代表 = band 内最后一条,引用它
      rowId: r.id,
    })
  }
  return byUser
}

export function buildProactivePrompt(promptBody: string): string {
  return `${PROACTIVE_SUFFIX}\n\n${promptBody}`
}

export function emitSilent(args: {
  sessionKey: string
  channel: ChannelId
  chatId: string
  userId: string
  detail: string
}): void {
  bus.emit("resolution.recorded", {
    kind: "proactive_silent",
    sessionKey: args.sessionKey,
    channel: args.channel,
    chatId: args.chatId,
    userId: args.userId,
    detail: args.detail,
  })
}
