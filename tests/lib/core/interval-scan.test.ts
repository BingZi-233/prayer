import { afterEach, describe, expect, it, vi } from "vitest"
import { startIntervalScan } from "@/lib/core/interval-scan"

describe("startIntervalScan", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("防重入:上一轮未结束则跳过本次触发", async () => {
    vi.useFakeTimers()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const scan = vi.fn(() => gate)
    const stop = startIntervalScan({
      intervalMs: 1000,
      scan,
      onError: vi.fn(),
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(scan).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(scan).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(0)
    stop()
  })

  it("scan 抛错后下一轮仍会跑", async () => {
    vi.useFakeTimers()
    const onError = vi.fn()
    const scan = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(undefined)
    const stop = startIntervalScan({
      intervalMs: 1000,
      scan,
      onError,
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(scan).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(scan).toHaveBeenCalledTimes(2)
    stop()
  })

  it("teardown 后不再触发", async () => {
    vi.useFakeTimers()
    const scan = vi.fn(async () => {})
    const stop = startIntervalScan({
      intervalMs: 1000,
      scan,
      onError: vi.fn(),
    })
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(scan).not.toHaveBeenCalled()
  })
})
