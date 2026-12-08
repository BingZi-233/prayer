import { bus, emitErrorSafely } from "../core/bus"
import type { Repo } from "../core/db/repo"
import type { IncomingMessage } from "../core/chat/events"
import {
  isAdminSurface,
  isChatEnabled,
  isQqBotC2cChat,
  type ChatRef,
} from "../core/chat/enabled-chats"
import { isCommandMessage } from "./command-keywords"
import {
  isAdminSenderRole,
  isMessageTriggered,
  isSelfMessage,
} from "./judges/trigger-judge"

export interface MessageBufferDeps {
  repo: Repo
  botQQ: number
  /** 额外监听的 QQ:atList 命中其中任一也算 @bot(与 gateway 口径一致) */
  extraAtQQs?: number[]
  /** 统一生效会话 */
  enabledChats: ChatRef[]
  /** 管理面：不缓冲 */
  adminSurface: ChatRef | null
  /** QQ 官方机器人单聊是否放行（主链路用；单聊仍不入群缓冲） */
  qqbotC2cEnabled?: boolean
}

// 旁路缓冲:每条用户群消息落 group_messages,供反思轮询与线程上文回看。
// 排除管理面、bot 自己、无图空文本、整句命令、非生效会话;群管发言同步续期人工接待超时。
export function registerMessageBuffer(deps: MessageBufferDeps): () => void {
  const { repo, botQQ, enabledChats, adminSurface } = deps
  const botId = String(botQQ)
  const extraAtQQs = (deps.extraAtQQs ?? []).map(String)
  const enabledCfg = {
    enabledChats,
    qqbotC2cEnabled: deps.qqbotC2cEnabled,
  }

  const onReceived = (msg: IncomingMessage) => {
    const { channel, chatId, userId } = msg
    // 管理面不缓冲
    if (isAdminSurface(adminSurface, channel, chatId)) return
    // QQ 官方机器人单聊不入群消息反思缓冲
    if (channel === "qqbot" && isQqBotC2cChat(chatId)) return
    // 跨渠道自回声过滤
    if (isSelfMessage(msg, botId)) return
    if (!isChatEnabled(enabledCfg, channel, chatId)) return

    const trimmed = msg.rawText?.trim() ?? ""
    const hasImages = Boolean(msg.images && msg.images.length > 0)
    if (!trimmed && !hasImages) return
    // 整句命令(重置/帮助/转人工/恢复自动)不入缓冲,避免污染 prior 上下文
    if (trimmed && isCommandMessage(trimmed)) return

    const bufferedText = trimmed || "[图片]"
    // @bot 或引用回复机器人的消息打标:主链路在处理,主动补位扫描不拿它当「无人应答」候选
    const mentionedBot = isMessageTriggered(msg, botId, extraAtQQs)
    try {
      repo.bufferGroupMessage(
        channel,
        chatId,
        userId,
        msg.senderRole ?? null,
        bufferedText,
        msg.messageId,
        mentionedBot
      )
      // 群管/群主在生效群发言时刷新该群人工接待会话的活跃时间，顺延超时窗口
      if (isAdminSenderRole(msg.senderRole)) {
        repo.recordAdminChatActivity(channel, chatId)
      }
    } catch (err) {
      emitErrorSafely({
        scope: "message-buffer",
        err,
        userVisible: false,
      })
    }
  }

  bus.on("message.received", onReceived)
  return () => bus.off("message.received", onReceived)
}
