import { bus, emitErrorSafely } from "../core/bus"
import type { Repo } from "../core/db/repo"
import type { IncomingMessage } from "../core/chat/events"
import type { ChannelId } from "../core/chat/types"
import { makeDedupeKey, makeSessionKey } from "../core/chat/ids"
import {
  isAdminSurface,
  isChatEnabled,
  type ChatRef,
} from "../core/chat/enabled-chats"
import { matchUserCommand } from "./judges/command-matcher"
import {
  isAtTrigger,
  isMessageTriggered,
  isSelfMessage,
} from "./judges/trigger-judge"
import {
  THREAD_USER_LINES,
  THREAD_OTHER_LINES,
  THREAD_WINDOW_MS,
  assembleThread,
  formatThreadContext,
  type ThreadTurn,
} from "./prior-context"

export { isAtTrigger }

export interface GatewayDeps {
  repo: Repo
  botQQ: number
  /** 额外监听的 QQ:atList 命中其中任一时也当 @bot */
  extraAtQQs?: number[]
  /** 统一生效会话（chat-ref）；由 assemble 从 config 解析后注入 */
  enabledChats: ChatRef[]
  /** QQ 官方机器人单聊是否放行 */
  qqbotC2cEnabled?: boolean
  /**
   * 管理命令面 + 转人工通知目标。
   * null = 无管理侧（人工关键词改引导官网）。
   */
  adminSurface: ChatRef | null
  /** 固定支持链接,办不了/人工时附带 */
  supportUrl?: string
}

function helpText(supportUrl?: string): string {
  const link = supportUrl ? `\n官网：${supportUrl}` : ""
  return `用法：@我（或直接回复我的消息）提问；重置：@我 后发「重置」；人工：@我 后发「人工」；退出人工：@我 后发「恢复自动」。${link}`
}

function adminHelpText(): string {
  return "本群仅处理管理命令:`!reset <sessionKey>` 重置该会话上下文;`!resume <sessionKey>` 恢复自动答。客服问答请在生效会话内进行。"
}

function sendText(
  channel: ChannelId,
  chatId: string,
  text: string,
  replyToId?: string
): void {
  bus.emit("action.send", { channel, chatId, text, replyToId })
}

export function registerGateway(deps: GatewayDeps): () => void {
  const { repo, botQQ, supportUrl, enabledChats, adminSurface } = deps
  const extraAtQQs = (deps.extraAtQQs ?? []).map(String)
  const botQQStr = String(botQQ)
  const enabledCfg = {
    enabledChats,
    qqbotC2cEnabled: deps.qqbotC2cEnabled,
  }

  const onReceived = (msg: IncomingMessage) => {
    const { channel, chatId, userId, messageId } = msg
    if (isSelfMessage(msg, botQQStr)) return

    const onAdmin = isAdminSurface(adminSurface, channel, chatId)

    // 管理面只负责管理:仅吃 !reset / !resume,绝不进客服流程
    // （不建 session、不答话、不转人工、不吃「重置/人工/帮助」关键词）
    if (onAdmin && adminSurface) {
      const trimmed = (msg.rawText ?? "").trim()
      if (!trimmed.startsWith("!")) return
      // 先做消息去重，防止通道重连重放管理命令导致重复重置/恢复
      if (repo.seenMessage(makeDedupeKey(channel, chatId, messageId))) return

      const mReset = trimmed.match(/^!reset\s+(\S+)/)
      if (mReset) {
        const targetKey = mReset[1]!
        if (!repo.getSessionState(targetKey)) {
          sendText(
            adminSurface.channel,
            adminSurface.chatId,
            `未找到会话 ${targetKey}，无需重置。`
          )
          return
        }
        repo.clearResumeId(targetKey)
        sendText(
          adminSurface.channel,
          adminSurface.chatId,
          `已重置会话 ${targetKey} 的对话上下文。`
        )
        return
      }
      const mResume = trimmed.match(/^!resume\s+(\S+)/)
      if (mResume) {
        bus.emit("handoff.resumed", { sessionKey: mResume[1]!, by: "admin" })
        return
      }
      // 未识别的 ! 命令 → 回管理用法
      sendText(channel, chatId, adminHelpText(), messageId)
      return
    }

    // 生效会话门:非白名单 → 完全忽略
    if (!isChatEnabled(enabledCfg, channel, chatId)) return

    const triggered = isMessageTriggered(msg, botQQStr, extraAtQQs)
    if (!triggered) return
    if (repo.seenMessage(makeDedupeKey(channel, chatId, messageId))) return
    const sessionKey = makeSessionKey(channel, chatId, userId)

    const body = (msg.rawText ?? "").trim()
    const hasBody = body.length > 0
    const hasImages = !!msg.images?.length
    const cmd = matchUserCommand(body)

    // human-mode:已转人工 → 暂停自动抢答，但支持用户自助重置或自助退出人工模式
    if (repo.isHumanMode(sessionKey)) {
      if (cmd === "resume_auto") {
        bus.emit("handoff.resumed", { sessionKey, by: "admin" })
        return
      }
      if (cmd === "reset") {
        repo.clearResumeId(sessionKey)
        sendText(
          channel,
          chatId,
          "已重置对话上下文。当前仍在人工接待中；如需切回自动客服，请 @我 发送「恢复自动」。",
          messageId
        )
      }
      return
    }

    // 用户自助重置:清 resumeId(并递增 epoch 阻断在途回复),不转 Agent
    if (cmd === "reset") {
      repo.clearResumeId(sessionKey)
      sendText(channel, chatId, "对话已重置。", messageId)
      bus.emit("resolution.recorded", {
        kind: "reset",
        sessionKey,
        channel,
        chatId,
        userId,
      })
      return
    }

    // 非人工模式下用户发「恢复自动」:友好提示当前已在自动客服模式
    if (cmd === "resume_auto") {
      sendText(
        channel,
        chatId,
        "当前已是自动客服模式，请直接描述您的问题。",
        messageId
      )
      return
    }

    // 用法说明
    if (cmd === "help") {
      sendText(channel, chatId, helpText(supportUrl), messageId)
      return
    }

    // 转人工：有管理面 → handoff 事件（通知走 adminSurface）；无管理面 → 引导官网
    if (cmd === "handoff") {
      if (!adminSurface) {
        const link = supportUrl ? ` 也可访问 ${supportUrl} 联系支持。` : ""
        sendText(
          channel,
          chatId,
          `未配置管理侧转人工通道。请通过官网联系客服。${link}`.trim(),
          messageId
        )
        return
      }
      const lastQ = repo.lastQuestion(sessionKey) ?? body
      bus.emit("handoff.requested", {
        channel,
        sessionKey,
        chatId,
        userId,
        lastQuestion: lastQ || "用户请求转人工",
        reason: "user",
      })
      return
    }

    // 近期群聊（该用户 + 群管/群友 + 客服刚说过的话），不是只看此人自己的上一句。
    // gateway 先于 message-buffer 注册，当前消息通常还没入库；excludeMessageId 是双保险。
    let thread: ThreadTurn[] = []
    try {
      const since = Math.max(
        repo.priorSince(sessionKey),
        Date.now() - THREAD_WINDOW_MS
      )
      const messages = repo.recentThreadMessages(channel, chatId, since, {
        userId,
        userLimit: THREAD_USER_LINES,
        otherLimit: THREAD_OTHER_LINES,
        excludeMessageId: messageId,
      })
      const botReplies = repo.recentBotReplies(
        channel,
        chatId,
        since,
        Date.now(),
        THREAD_OTHER_LINES
      )
      thread = assembleThread({ messages, botReplies, userId })
    } catch (err) {
      emitErrorSafely({
        scope: "gateway.prior-context",
        err,
        sessionKey,
        channel,
        chatId,
        userVisible: false,
      })
      thread = []
    }

    // 纯 @ 无正文/图/上文：回用法说明（常见「@ 了但无回复」）
    if (!hasBody && !hasImages && thread.length === 0) {
      sendText(channel, chatId, helpText(supportUrl), messageId)
      bus.emit("resolution.recorded", {
        kind: "ack",
        sessionKey,
        channel,
        chatId,
        userId,
        detail: "empty-after-mention",
      })
      return
    }

    const text = thread.length ? formatThreadContext(thread, body) : body
    // 记录最近问题,供列表预览 / 转人工摘要。纯 @ 用该用户自己的上一句，不拿群管的话当问题。
    const lastUserLine = [...thread].reverse().find((t) => t.speaker === "user")
    const lastQ = body || lastUserLine?.text || ""
    if (lastQ) repo.setLastQuestion(sessionKey, lastQ)

    bus.emit("message.qualified", {
      channel,
      sessionKey,
      chatId,
      userId,
      messageId,
      text,
      images: msg.images,
      quoted: msg.quoted,
      forwarded: msg.forwarded,
    })
  }

  bus.on("message.received", onReceived)
  return () => bus.off("message.received", onReceived)
}
