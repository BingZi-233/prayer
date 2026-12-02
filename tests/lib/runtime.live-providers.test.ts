import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/core/overview", () => ({
  getOverview: vi.fn(() => ({ brandName: "overview-snap" })),
}))
vi.mock("@/lib/model/stats/usage-view", () => ({
  getUsageView: vi.fn(() => ({ rows: ["usage-snap"] })),
}))

import { liveHub } from "@/lib/core/live/hub"
import { getOverview } from "@/lib/core/overview"
import { getUsageView } from "@/lib/model/stats/usage-view"
import { bindLiveSnapshotProviders, getRuntime } from "@/lib/runtime"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("bindLiveSnapshotProviders", () => {
  it("注册 status/overview/usage;overview/usage 抛错留给 hub 降级", () => {
    const spy = vi
      .spyOn(liveHub, "registerProvider")
      .mockImplementation(() => {})
    bindLiveSnapshotProviders()
    const byTopic = Object.fromEntries(
      spy.mock.calls.map(([topic, fn]) => [topic, fn])
    )
    expect(Object.keys(byTopic).sort()).toEqual(
      ["overview", "status", "usage"].sort()
    )
    expect(byTopic.status()).toEqual(getRuntime().getStatus())
    expect(byTopic.overview()).toEqual({ brandName: "overview-snap" })
    expect(byTopic.usage()).toEqual({ rows: ["usage-snap"] })

    vi.mocked(getOverview).mockImplementation(() => {
      throw new Error("not ready")
    })
    vi.mocked(getUsageView).mockImplementation(() => {
      throw new Error("not ready")
    })
    expect(() => byTopic.overview()).toThrow("not ready")
    expect(() => byTopic.usage()).toThrow("not ready")
  })
})
