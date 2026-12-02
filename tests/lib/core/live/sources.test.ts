import { afterEach, describe, expect, it, vi } from "vitest"
import { bus } from "@/lib/core/bus"
import { logger } from "@/lib/core/logger"
import { liveHub } from "@/lib/core/live/hub"
import { BUS_TOPICS, bindLiveSources } from "@/lib/core/live/sources"

afterEach(() => {
  vi.restoreAllMocks()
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
})
