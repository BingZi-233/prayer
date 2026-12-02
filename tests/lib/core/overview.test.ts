import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAppContext } = vi.hoisted(() => ({
  getAppContext: vi.fn(),
}))

vi.mock("@/lib/core/app-context", () => ({ getAppContext }))

import { buildOverview, getOverview } from "@/lib/core/overview"
import type { OverviewSource } from "@/lib/core/overview"

function fakeSource(
  overrides: {
    cfg?: Partial<OverviewSource["cfg"]>
    repo?: Partial<OverviewSource["repo"]>
  } = {}
): OverviewSource {
  return {
    cfg: {
      dbPath: ":memory:",
      brandName: "Prayer",
      brandDescription: "客服",
      enabledChats: [{ channel: "qq" }],
      usageBudgetUsd: 10,
      ...overrides.cfg,
    },
    repo: {
      resolutionCounts: () => ({
        auto: 8,
        proactive: 1,
        handoff: 1,
        error: 2,
        operational_error: 50,
      }),
      usageDailyTotalCost: () => 1.25,
      proactiveBadCount: () => 3,
      countReflectionEntries: () => 10,
      countReflectionsByStatus: () => ({ pending: 4 }),
      countHumanSessions: () => 2,
      outbox: {
        statusCounts: () => ({
          pending: 1,
          sending: 0,
          sent: 9,
          failed: 2,
        }),
      },
      ...overrides.repo,
    },
  }
}

beforeEach(() => {
  getAppContext.mockReset().mockImplementation(() => {
    throw new Error("not ready")
  })
})

describe("buildOverview", () => {
  it("运维错误不进自动解决率分母,缺省 kind 记 0", () => {
    const now = new Date("2026-06-15T12:00:00")
    const snap = buildOverview(fakeSource(), now)
    const expectedSince = new Date(now)
    expectedSince.setHours(0, 0, 0, 0)

    expect(snap.brandName).toBe("Prayer")
    expect(snap.enabledChats).toBe(1)
    expect(snap.reflectionPendingCount).toBe(4)
    expect(snap.humanSessions).toBe(2)
    expect(snap.metrics).toMatchObject({
      since: expectedSince.getTime(),
      auto: 8,
      proactive: 1,
      handoff: 1,
      error: 2,
      operationalErrors: 50,
      blocked: 0,
      proactiveSilent: 0,
      autoResolutionRate: 8 / 12,
      proactiveBad: 3,
      usageCostUsd: 1.25,
      usageBudgetUsd: 10,
      outbox: { pending: 1, sending: 0, sent: 9, failed: 2 },
      storage: { dbBytes: 0, walBytes: 0, shmBytes: 0 },
    })
  })

  it("无业务结果时自动解决率为 null", () => {
    const snap = buildOverview(
      fakeSource({
        repo: {
          resolutionCounts: () => ({ operational_error: 7 }),
        },
      })
    )
    expect(snap.metrics.auto).toBe(0)
    expect(snap.metrics.operationalErrors).toBe(7)
    expect(snap.metrics.autoResolutionRate).toBeNull()
  })
})

describe("getOverview", () => {
  it("上下文未就绪时抛错,供 live provider 降级", () => {
    expect(() => getOverview()).toThrow("not ready")
  })

  it("把 AppContext 交给 buildOverview", () => {
    getAppContext.mockReturnValue(fakeSource())
    const snap = getOverview()
    expect(snap.brandName).toBe("Prayer")
    expect(snap.metrics.usageCostUsd).toBe(1.25)
  })
})
