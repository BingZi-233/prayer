import { bus, emitErrorSafely } from "../core/bus"
import type { Repo } from "../core/db/repo"
import type { HandoffRequested, HandoffResumed } from "../core/chat/events"
import type { ChannelId } from "../core/chat/types"
import type { ChatRef } from "../core/chat/enabled-chats"
import { HandoffService } from "./state/handoff-service"

export interface HandoffHandlerDeps {
  repo: Repo
  /**
   * 管理侧通知目标（chat-ref）。
   * 用户回复始终回 e.channel；通知只发到此 surface。
   * null = 不抄送管理侧。
   */
  adminSurface: ChatRef | null
  handoffTimeoutMin: number
  /** 转人工时是否通知管理群;默认 true。也可按事件 reason 覆盖 */
  notifyAdmin?: boolean
  /** 群策略:某会话是否通知管理群 */
  shouldNotify?: (channel: ChannelId, chatId: string) => boolean
  now?: () => number
  /** 超时扫描周期 ms;默认 60s */
  scanMs?: number
}

export function registerHandoffHandler(deps: HandoffHandlerDeps): () => void {
  const {
    repo,
    adminSurface,
    handoffTimeoutMin,
    notifyAdmin = true,
    shouldNotify,
    now = () => Date.now(),
    scanMs = 60_000,
  } = deps
  const service = new HandoffService(repo)

  const onRequested = (e: HandoffRequested) => {
    const doNotify = shouldNotify
      ? shouldNotify(e.channel, e.chatId)
      : notifyAdmin
    service.requestHandoff({
      sessionKey: e.sessionKey,
      channel: e.channel,
      chatId: e.chatId,
      userId: e.userId,
      lastQuestion: e.lastQuestion,
      reason: e.reason,
      adminSurface,
      notifyUser: true,
      notifyAdmin: doNotify,
    })
  }

  const onResumed = (e: HandoffResumed) => {
    const res = service.resumeHandoff({
      sessionKey: e.sessionKey,
      by: e.by,
      adminSurface,
      notifyUser: true,
      notifyAdmin: true,
    })
    // 管理群手动敲 !resume <key> 但目标不在人工模式(如敲错 sessionKey)时给出诊断回执
    if (!res.changed && e.by === "admin" && adminSurface) {
      bus.emit("action.send", {
        channel: adminSurface.channel,
        chatId: adminSurface.chatId,
        text: `未找到处于人工接待中的会话 ${e.sessionKey}（请核对 sessionKey 是否完整准确）。`,
      })
    }
  }

  const tick = () => {
    try {
      const cutoff = now() - handoffTimeoutMin * 60_000
      for (const key of repo.expiredHumanSessions(cutoff)) {
        bus.emit("handoff.resumed", { sessionKey: key, by: "timeout" })
      }
    } catch (err) {
      emitErrorSafely({
        scope: "handoff-timeout",
        err,
        userVisible: false,
      })
    }
  }

  const timer = setInterval(tick, scanMs)
  try {
    bus.on("handoff.requested", onRequested)
    bus.on("handoff.resumed", onResumed)
    // 启动时也扫一次,避免长时间未启动积压
    tick()
  } catch (err) {
    bus.off("handoff.requested", onRequested)
    bus.off("handoff.resumed", onResumed)
    clearInterval(timer)
    throw err
  }

  return () => {
    bus.off("handoff.requested", onRequested)
    bus.off("handoff.resumed", onResumed)
    clearInterval(timer)
  }
}
