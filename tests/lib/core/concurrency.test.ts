import { describe, expect, it } from "vitest"
import { makeSerialQueue, mapWithConcurrency } from "@/lib/core/concurrency"

describe("mapWithConcurrency", () => {
  it("keeps order and bounds active workers", async () => {
    let active = 0
    let maxActive = 0
    const out = await mapWithConcurrency(
      [1, 2, 3, 4, 5, 6],
      4,
      async (n, i) => {
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise((r) => setTimeout(r, 2 + (5 - i)))
        active--
        return n * 2
      }
    )
    expect(out).toEqual([2, 4, 6, 8, 10, 12])
    expect(maxActive).toBeLessThanOrEqual(4)
  })
  it("propagates worker errors and rejects non-positive limits", async () => {
    await expect(
      mapWithConcurrency([1], 4, async () => {
        throw new Error("boom")
      })
    ).rejects.toThrow("boom")
    await expect(mapWithConcurrency([], 0, async (x) => x)).rejects.toThrow(
      RangeError
    )
  })
})

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

describe("makeSerialQueue", () => {
  it("顺序执行排队任务", async () => {
    const serialize = makeSerialQueue()
    const events: string[] = []
    let release!: () => void
    let started!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    const first = serialize(async () => {
      events.push("first:start")
      started()
      await gate
      events.push("first:end")
      return 1
    })
    await firstStarted

    const second = serialize(async () => {
      events.push("second")
      return 2
    })
    await tick()
    expect(events).toEqual(["first:start"])

    release()
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2])
    expect(events).toEqual(["first:start", "first:end", "second"])
  })

  it("前一个失败后一个仍跑", async () => {
    const serialize = makeSerialQueue()
    await expect(
      serialize(async () => {
        throw new Error("first failed")
      })
    ).rejects.toThrow("first failed")

    await expect(serialize(async () => "second ok")).resolves.toBe("second ok")
  })
})
