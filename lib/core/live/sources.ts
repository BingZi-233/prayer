import { bus } from "../bus"
import type { EventMap } from "../chat/events"
import { logger, presentLogEntry } from "../logger"
import { liveHub } from "./hub"
import type { LiveTopic } from "./topics"

/**
 * bus 事件 → 失效主题。Record 强制覆盖 EventMap 全部事件,新增事件忘了接会编译失败。
 * 消息流事件会改动会话列表、群活跃度、首页概览与运行状态(最近收发时间)。
 */
const MESSAGE_FLOW: LiveTopic[] = ["status", "overview", "sessions", "groups"]

export const BUS_TOPICS: Record<keyof EventMap, LiveTopic[]> = {
  "message.received": MESSAGE_FLOW,
  "message.qualified": MESSAGE_FLOW,
  "reply.ready": MESSAGE_FLOW,
  "action.send": MESSAGE_FLOW,
  "delivery.planned": MESSAGE_FLOW,
  "delivery.recorded": MESSAGE_FLOW,
  "error.occurred": ["status", "overview", "logs"],
  "handoff.requested": MESSAGE_FLOW,
  "handoff.resumed": MESSAGE_FLOW,
  "resolution.recorded": [...MESSAGE_FLOW, "usage", "ranking"],
}

const g = globalThis as unknown as { __prayerLiveSourcesBound?: boolean }

/** 把 bus 与 logger 接到 liveHub。进程内只接一次(instrumentation 启动时调用)。 */
export function bindLiveSources(): void {
  if (g.__prayerLiveSourcesBound) return
  g.__prayerLiveSourcesBound = true
  for (const [event, topics] of Object.entries(BUS_TOPICS) as Array<
    [keyof EventMap, LiveTopic[]]
  >) {
    bus.on(event, () => liveHub.notify(...topics))
  }
  logger.onEntry((entry) => {
    liveHub.enqueue("logs", presentLogEntry(entry))
  })
}
