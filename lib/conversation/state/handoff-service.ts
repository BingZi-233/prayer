import { bus } from "../../core/bus"
import {
  legacySessionKeyToCanonical,
  parseSessionKey,
} from "../../core/chat/ids"
import type { ChannelId } from "../../core/chat/types"
import type { ChatRef } from "../../core/chat/enabled-chats"
import type { Repo } from "../../core/db/repo"
import { liveHub } from "../../core/live/hub"

export interface RequestHandoffInput {
  sessionKey: string
  channel?: ChannelId
  chatId?: string
  userId?: string
  lastQuestion?: string
  reason?: "user" | "admin" | "system" | "ui"
  adminSurface?: ChatRef | null
  notifyUser?: boolean
  notifyAdmin?: boolean
}

export interface ResumeHandoffInput {
  sessionKey: string
  by?: "timeout" | "admin" | "ui" | "user"
  adminSurface?: ChatRef | null
  notifyUser?: boolean
  notifyAdmin?: boolean
}

export interface HandoffTransitionResult {
  changed: boolean
  channel?: ChannelId
  chatId?: string
}

function resolveChatFromSessionKey(
  sessionKey: string,
  channel?: ChannelId,
  chatId?: string
): { channel?: ChannelId; chatId?: string; userId?: string } {
  if (channel && chatId) return { channel, chatId }
  const parsed = parseSessionKey(legacySessionKeyToCanonical(sessionKey))
  if (!parsed) return { channel, chatId }
  return {
    channel: channel ?? parsed.channel,
    chatId: chatId ?? parsed.chatId,
    userId: parsed.userId,
  }
}

/**
 * 显式人工接管领域状态服务:
 * 封装 sessions(human_mode/mode/epoch) 与 tickets(open/closed) 的跨表原子迁移，
 * 供网关、自动超时轮询、后台管理 API 共用，彻底解除管理 API 对 EventEmitter 监听器在线的强耦合。
 */
export class HandoffService {
  constructor(private readonly repo: Repo) {}

  requestHandoff(input: RequestHandoffInput): HandoffTransitionResult {
    const target = resolveChatFromSessionKey(
      input.sessionKey,
      input.channel,
      input.chatId
    )
    const userId = input.userId ?? target.userId
    const summary =
      input.lastQuestion?.trim() ||
      this.repo.lastQuestion(input.sessionKey) ||
      (input.reason === "ui" ? "后台管理员手动接管" : "用户请求转人工")

    const accepted = this.repo.transaction(() => {
      if (this.repo.isHumanMode(input.sessionKey)) return false
      this.repo.setHumanMode(input.sessionKey, true)
      if (input.lastQuestion?.trim()) {
        this.repo.setLastQuestion(input.sessionKey, input.lastQuestion.trim())
      }
      this.repo.createTicket(input.sessionKey, summary)
      return true
    })

    if (!accepted) {
      if (input.notifyUser !== false && target.channel && target.chatId) {
        bus.emit("action.send", {
          channel: target.channel,
          chatId: target.chatId,
          text: "人工客服转接处理中。",
        })
      }
      return { changed: false, channel: target.channel, chatId: target.chatId }
    }

    this.repo.insertResolution("handoff", {
      sessionKey: input.sessionKey,
      channel: target.channel,
      chatId: target.chatId,
      userId,
      detail: input.reason === "ui" ? "ui_takeover" : "human",
    })
    liveHub.notify("sessions", "status", "overview")

    if (input.notifyUser !== false && target.channel && target.chatId) {
      bus.emit("action.send", {
        channel: target.channel,
        chatId: target.chatId,
        text: "已转接人工客服。群管会回复；期间暂停自动答复（如需退出可 @我 发送「恢复自动」）。",
      })
    }

    if (input.notifyAdmin && input.adminSurface) {
      const q = summary.slice(0, 200)
      const loc =
        target.channel && target.chatId
          ? `${target.channel}:${target.chatId}`
          : input.sessionKey
      bus.emit("action.send", {
        channel: input.adminSurface.channel,
        chatId: input.adminSurface.chatId,
        text: `【转人工】会话 ${input.sessionKey}\n用户 ${userId ?? "未知"} 在 ${loc}\n问题:${q || "(无)"}\n恢复自动答:!resume ${input.sessionKey}`,
      })
    }

    return { changed: true, channel: target.channel, chatId: target.chatId }
  }

  resumeHandoff(input: ResumeHandoffInput): HandoffTransitionResult {
    const resumed = this.repo.transaction(() => {
      if (!this.repo.isHumanMode(input.sessionKey)) return false
      this.repo.setHumanMode(input.sessionKey, false)
      this.repo.closeOpenTicketsForSession(input.sessionKey)
      return true
    })

    const target = resolveChatFromSessionKey(input.sessionKey)
    if (!resumed) {
      return { changed: false, channel: target.channel, chatId: target.chatId }
    }

    liveHub.notify("sessions", "status", "overview")

    if (input.notifyUser !== false && target.channel && target.chatId) {
      bus.emit("action.send", {
        channel: target.channel,
        chatId: target.chatId,
        text: "已恢复自动客服。有问题请 @我。",
      })
    }

    if (input.notifyAdmin !== false && input.adminSurface) {
      bus.emit("action.send", {
        channel: input.adminSurface.channel,
        chatId: input.adminSurface.chatId,
        text: `已恢复自动答: ${input.sessionKey}${input.by ? ` (${input.by})` : ""}`,
      })
    }

    return { changed: true, channel: target.channel, chatId: target.chatId }
  }
}
