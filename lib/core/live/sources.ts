import { bus } from "../bus"
import type { EventMap } from "../chat/events"
import { logger, presentLogEntry } from "../logger"
import { liveHub } from "./hub"
import type { LiveTopic } from "./topics"

/**
 * bus 事件 → 失效主题。Record 强制覆盖 EventMap 全部事件,新增事件忘了接会编译失败。
 *
 * 消息流(status/sessions/groups):收消息、合格、回复、投递都会改会话列表、
 * 群活跃度与运行状态(最近收发时间)。
 *
 * overview 只跟会改其字段的事件:
 * - resolutionCounts ← resolution.recorded;error.occurred 旁路落库 error/operational_error
 *   (错误日志行由 logger.onEntry → enqueue("logs") 覆盖,不再映射 logs,
 *   避免无增量缓冲时整页 invalidate 重拉 2000 条)
 * - humanSessions ← handoff.requested / handoff.resumed
 * - outbox.statusCounts ← action.send 入队、delivery.recorded 送达/失败
 *   (delivery.recorded 还会把 proactiveBad 计为 sent)
 * - message.received / qualified / reply.ready / delivery.planned 不改上述字段
 *
 * usageCostUsd 由 usage 持久化直接 notify("usage","overview");
 * 反思条数由反思循环直接 notify;配置/存储走 notifyAll 或 60s 兜底。
 */
const MESSAGE_FLOW: LiveTopic[] = ["status", "sessions", "groups"]

/** 出站入队改 outbox 计数;转人工改 humanSessions。 */
const MESSAGE_FLOW_OVERVIEW: LiveTopic[] = [...MESSAGE_FLOW, "overview"]

export const BUS_TOPICS: Record<keyof EventMap, LiveTopic[]> = {
  "message.received": MESSAGE_FLOW,
  "message.qualified": MESSAGE_FLOW,
  "reply.ready": MESSAGE_FLOW,
  "action.send": MESSAGE_FLOW_OVERVIEW,
  "delivery.planned": MESSAGE_FLOW,
  "delivery.recorded": MESSAGE_FLOW_OVERVIEW,
  "error.occurred": ["status", "overview"],
  "handoff.requested": MESSAGE_FLOW_OVERVIEW,
  "handoff.resumed": MESSAGE_FLOW_OVERVIEW,
  "resolution.recorded": [...MESSAGE_FLOW_OVERVIEW, "usage", "ranking"],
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
