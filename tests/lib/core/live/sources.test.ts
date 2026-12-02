import { afterEach, describe, expect, it, vi } from "vitest"
import { bus } from "@/lib/core/bus"
import { logger } from "@/lib/core/logger"
import { liveHub } from "@/lib/core/live/hub"
import { BUS_TOPICS, bindLiveSources } from "@/lib/core/live/sources"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("bindLiveSources", () => {
  it("bus 事件按映射通知,日志写入通知 logs;重复绑定不重复订阅", () => {
    const notify = vi.spyOn(liveHub, "notify").mockImplementation(() => {})
    bindLiveSources()
    bindLiveSources()

    bus.emit("resolution.recorded", {} as never)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(...BUS_TOPICS["resolution.recorded"])
    expect(BUS_TOPICS["resolution.recorded"]).toContain("usage")

    notify.mockClear()
    logger.info("hello")
    expect(notify).toHaveBeenCalledWith("logs")
  })
})
