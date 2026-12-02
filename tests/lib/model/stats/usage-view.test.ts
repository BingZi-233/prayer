import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAppContext } = vi.hoisted(() => ({
  getAppContext: vi.fn(),
}))

vi.mock("@/lib/core/app-context", () => ({ getAppContext }))

import { usageStats } from "@/lib/model/stats/usage"
import {
  toolStats,
  RUN_TOTAL_TOOL,
  KB_PREFETCH_TOOL,
} from "@/lib/model/stats/tool"
import { buildUsageView, getUsageView } from "@/lib/model/stats/usage-view"

const EMPTY = {
  count: 0,
  cacheRead: 0,
  cacheCreation: 0,
  input: 0,
  output: 0,
  costUsd: 0,
}

beforeEach(() => {
  usageStats.reset()
  toolStats.reset()
  getAppContext.mockReset().mockImplementation(() => {
    throw new Error("not ready")
  })
})

describe("buildUsageView", () => {
  it("已知调用点即使零用量也出列,未知 site 按成本降序附在末尾", () => {
    const view = buildUsageView({
      process: {
        agent: {
          count: 2,
          cacheRead: 8,
          cacheCreation: 2,
          input: 2,
          output: 4,
          costUsd: 0.2,
        },
        zed: { ...EMPTY, count: 1, costUsd: 0.05 },
        aaa: { ...EMPTY, count: 1, costUsd: 0.3 },
      },
      toolProcess: {
        [RUN_TOTAL_TOOL]: { runs: 2, calls: 5 },
        kb_search: { runs: 2, calls: 5 },
        [KB_PREFETCH_TOOL]: { runs: 1, calls: 1 },
      },
      day: "2026-12-02",
      daily: {
        costUsd: 1.5,
        budgetUsd: 10,
        rows: [
          {
            site: "agent",
            count: 3,
            cacheRead: 0,
            cacheCreation: 0,
            input: 0,
            output: 0,
            costUsd: 1.5,
          },
        ],
        tools: [{ site: "agent", tool: "kb_search", runs: 3, calls: 6 }],
      },
    })

    expect(view.rows.map((r) => r.site)).toEqual([
      "agent",
      "intent",
      "answerability",
      "reflect",
      "compact",
      "promote",
      "promote-compose",
      "topic",
      "legacy-split",
      "aaa",
      "zed",
    ])
    expect(view.rows[0]).toMatchObject({
      site: "agent",
      label: "主客服",
      count: 2,
      costUsd: 0.2,
      hitRatio: 8 / (8 + 2 + 2),
    })
    expect(view.rows.find((r) => r.site === "intent")).toMatchObject({
      count: 0,
      costUsd: 0,
      hitRatio: 0,
    })
    expect(view.total).toMatchObject({ count: 4, costUsd: 0.55 })
    expect(view.total).not.toHaveProperty("site")
    expect(view.daily).toEqual({
      day: "2026-12-02",
      costUsd: 1.5,
      budgetUsd: 10,
      rows: [{ site: "agent", label: "主客服", count: 3, costUsd: 1.5 }],
    })
    expect(view.tools.process.rows.map((r) => r.tool)).toEqual([
      "kb_search",
      KB_PREFETCH_TOOL,
    ])
    expect(view.tools.process.rows[0]).toMatchObject({
      tool: "kb_search",
      perRun: 2.5,
    })
    expect(view.tools.process.coverage.totalRuns).toBe(2)
    expect(view.tools.daily.rows).toEqual([
      {
        tool: "kb_search",
        toolLabel: "kb_search",
        runs: 3,
        calls: 6,
        perRun: 2,
      },
    ])
  })

  it("无日表时 daily 为 null,工具日表为空", () => {
    const view = buildUsageView({
      process: {},
      toolProcess: undefined,
      day: "2026-12-02",
      daily: null,
    })
    expect(view.daily).toBeNull()
    expect(view.tools.daily.rows).toEqual([])
    expect(view.tools.daily.coverage.totalRuns).toBe(0)
  })
})

describe("getUsageView", () => {
  it("上下文未就绪时抛错,供 live provider 降级", () => {
    expect(() => getUsageView()).toThrow("not ready")
  })

  it("拼内存快照与日表", () => {
    usageStats.record("agent", {
      cacheRead: 4,
      cacheCreation: 0,
      input: 1,
      output: 2,
      costUsd: 0.01,
    })
    toolStats.recordRun("agent", { kb_search: 2 })
    getAppContext.mockReturnValue({
      cfg: { usageBudgetUsd: 9 },
      repo: {
        usageDaily: () => [
          {
            site: "agent",
            count: 1,
            cacheRead: 0,
            cacheCreation: 0,
            input: 0,
            output: 0,
            costUsd: 0.01,
          },
        ],
        usageDailyTotalCost: () => 0.01,
        toolStatsDaily: () => [
          { site: "agent", tool: "kb_search", runs: 1, calls: 2 },
        ],
      },
    })

    const view = getUsageView()
    expect(view.rows[0]).toMatchObject({
      site: "agent",
      count: 1,
      costUsd: 0.01,
    })
    expect(view.daily).toMatchObject({
      costUsd: 0.01,
      budgetUsd: 9,
    })
    expect(view.tools.process.rows[0]).toMatchObject({
      tool: "kb_search",
      calls: 2,
    })
    expect(view.tools.daily.rows[0]).toMatchObject({
      tool: "kb_search",
      calls: 2,
    })
  })
})
