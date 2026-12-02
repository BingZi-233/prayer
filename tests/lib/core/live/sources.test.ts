import { afterEach, describe, expect, it, vi } from "vitest"
import { bus } from "@/lib/core/bus"
import { logger } from "@/lib/core/logger"
import { liveHub } from "@/lib/core/live/hub"
import { BUS_TOPICS, bindLiveSources } from "@/lib/core/live/sources"
import type { EventMap } from "@/lib/core/chat/events"
import { registerErrorHandler } from "@/lib/conversation/error-handler"

afterEach(() => {
  vi.restoreAllMocks()
})

const MESSAGE_FLOW = ["status", "sessions", "groups"] as const
const WITH_OVERVIEW: (keyof EventMap)[] = [
  "action.send",
  "delivery.recorded",
  "error.occurred",
  "handoff.requested",
  "handoff.resumed",
  "resolution.recorded",
]
const WITHOUT_OVERVIEW: (keyof EventMap)[] = [
  "message.received",
  "message.qualified",
  "reply.ready",
  "delivery.planned",
]

describe("BUS_TOPICS", () => {
  it("消息流保留 status/sessions/groups,overview 只挂会改其字段的事件", () => {
    expect(BUS_TOPICS["message.received"]).toEqual([...MESSAGE_FLOW])
    expect(BUS_TOPICS["message.qualified"]).toEqual([...MESSAGE_FLOW])
    expect(BUS_TOPICS["reply.ready"]).toEqual([...MESSAGE_FLOW])
    expect(BUS_TOPICS["delivery.planned"]).toEqual([...MESSAGE_FLOW])

    expect(BUS_TOPICS["action.send"]).toEqual([...MESSAGE_FLOW, "overview"])
    expect(BUS_TOPICS["delivery.recorded"]).toEqual([
      ...MESSAGE_FLOW,
      "overview",
    ])
    expect(BUS_TOPICS["handoff.requested"]).toEqual([
      ...MESSAGE_FLOW,
      "overview",
    ])
    expect(BUS_TOPICS["handoff.resumed"]).toEqual([...MESSAGE_FLOW, "overview"])
    expect(BUS_TOPICS["error.occurred"]).toEqual(["status", "overview"])
    expect(BUS_TOPICS["resolution.recorded"]).toEqual([
      ...MESSAGE_FLOW,
      "overview",
      "usage",
      "ranking",
    ])

    for (const event of WITH_OVERVIEW) {
      expect(BUS_TOPICS[event], event).toContain("overview")
    }
    for (const event of WITHOUT_OVERVIEW) {
      expect(BUS_TOPICS[event], event).not.toContain("overview")
    }
  })
})

describe("bindLiveSources", () => {
  it("bus 事件按映射通知,日志写入 enqueue 脱敏条目;重复绑定不重复订阅", () => {
    const notify = vi.spyOn(liveHub, "notify").mockImplementation(() => {})
    const enqueue = vi.spyOn(liveHub, "enqueue").mockImplementation(() => {})
    bindLiveSources()
    bindLiveSources()

    bus.emit("resolution.recorded", {} as never)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(...BUS_TOPICS["resolution.recorded"])
    expect(BUS_TOPICS["resolution.recorded"]).toContain("usage")

    notify.mockClear()
    logger.info("hello")
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(enqueue).toHaveBeenCalledWith(
      "logs",
      expect.objectContaining({ msg: "hello", seq: expect.any(Number) })
    )
    expect(notify).not.toHaveBeenCalled()

    enqueue.mockClear()
    logger.error("dup", { raw: "dup" })
    expect(enqueue.mock.calls[0]?.[1]).toMatchObject({ msg: "dup" })
    expect(
      (enqueue.mock.calls[0]?.[1] as { raw?: string } | undefined)?.raw
    ).toBeUndefined()
  })

  it("error.occurred 不 invalidate logs:错误行由 error-handler 写入 logger 后 append", () => {
    const notify = vi.spyOn(liveHub, "notify").mockImplementation(() => {})
    const enqueue = vi.spyOn(liveHub, "enqueue").mockImplementation(() => {})
    bindLiveSources()
    const stop = registerErrorHandler()
    notify.mockClear()
    enqueue.mockClear()
    try {
      bus.emit("error.occurred", {
        scope: "test",
        err: "boom",
        userVisible: false,
      })
      expect(notify).toHaveBeenCalledWith("status", "overview")
      for (const call of notify.mock.calls) {
        expect(call).not.toContain("logs")
      }
      expect(enqueue).toHaveBeenCalledWith(
        "logs",
        expect.objectContaining({ msg: "boom", scope: "test" })
      )
    } finally {
      stop()
    }
  })
})
