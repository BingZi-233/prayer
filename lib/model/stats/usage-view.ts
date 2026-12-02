import { getAppContext } from "../../core/app-context"
import type { DailyToolUsage, DailyUsage } from "../../core/db/models"
import {
  usageStats,
  cacheHitRatio,
  USAGE_SITE_ORDER,
  USAGE_SITE_LABEL,
  type UsageStat,
} from "./usage"
import {
  toolStats,
  kbCoverage,
  shortToolName,
  RUN_TOTAL_TOOL,
  KB_PREFETCH_TOOL,
  KB_GROUNDED_TOOL,
  type KbCoverage,
  type ToolStat,
} from "./tool"

const ZERO: UsageStat = {
  count: 0,
  cacheRead: 0,
  cacheCreation: 0,
  input: 0,
  output: 0,
  costUsd: 0,
}

export interface UsageViewRow extends UsageStat {
  site: string
  label: string
  hitRatio: number
}

export interface ToolViewRow extends ToolStat {
  tool: string
  toolLabel: string
  perRun: number
}

export interface UsageToolSection {
  rows: ToolViewRow[]
  coverage: KbCoverage
}

export interface UsageDailyView {
  day: string
  costUsd: number
  budgetUsd: number
  rows: { site: string; label: string; count: number; costUsd: number }[]
}

export interface UsageView {
  rows: UsageViewRow[]
  total: UsageStat & { hitRatio: number }
  daily: UsageDailyView | null
  tools: {
    day: string
    process: UsageToolSection
    daily: UsageToolSection
  }
}

function siteLabel(site: string): string {
  return (USAGE_SITE_LABEL as Record<string, string>)[site] ?? site
}

function toRow(site: string, s: UsageStat): UsageViewRow {
  return {
    site,
    label: siteLabel(site),
    ...s,
    hitRatio: cacheHitRatio(s),
  }
}

// 伪工具行的中文名(真实工具名走 shortToolName 剥 MCP 前缀)
const TOOL_LABEL: Record<string, string> = {
  [KB_PREFETCH_TOOL]: "知识库预检索注入",
  [KB_GROUNDED_TOOL]: "有知识库依据(注入或检索)",
}

/** __run__ 是覆盖率分母、不进表格;其余按调用次数降序 */
function toToolRows(stats: Record<string, ToolStat>): ToolViewRow[] {
  return Object.entries(stats)
    .filter(([tool]) => tool !== RUN_TOTAL_TOOL)
    .map(([tool, s]) => ({
      tool,
      toolLabel: TOOL_LABEL[tool] ?? shortToolName(tool),
      ...s,
      perRun: s.runs > 0 ? s.calls / s.runs : 0,
    }))
    .sort((a, b) => b.calls - a.calls)
}

/** 日表行(site/tool/runs/calls) → 与内存快照同形的 site → tool → stat */
function groupDailyTools(
  rows: DailyToolUsage[]
): Record<string, Record<string, ToolStat>> {
  const out: Record<string, Record<string, ToolStat>> = {}
  for (const r of rows) {
    out[r.site] ??= {}
    out[r.site][r.tool] = { runs: r.runs, calls: r.calls }
  }
  return out
}

function toolSection(
  stats: Record<string, ToolStat> | undefined
): UsageToolSection {
  return {
    rows: toToolRows(stats ?? {}),
    coverage: kbCoverage(stats),
  }
}

function sumUsage(rows: UsageViewRow[]): UsageStat {
  return rows.reduce<UsageStat>(
    (a, r) => ({
      count: a.count + r.count,
      cacheRead: a.cacheRead + r.cacheRead,
      cacheCreation: a.cacheCreation + r.cacheCreation,
      input: a.input + r.input,
      output: a.output + r.output,
      costUsd: a.costUsd + r.costUsd,
    }),
    { ...ZERO }
  )
}

export interface UsageViewInput {
  process: Record<string, UsageStat>
  toolProcess: Record<string, ToolStat> | undefined
  day: string
  daily: {
    costUsd: number
    budgetUsd: number
    rows: DailyUsage[]
    tools: DailyToolUsage[]
  } | null
}

/** 构造 /api/usage 响应体。route 与 live provider 共用,保证形状一致。 */
export function buildUsageView(input: UsageViewInput): UsageView {
  const known = new Set<string>(USAGE_SITE_ORDER)
  const rows = [
    ...USAGE_SITE_ORDER.map((site) =>
      toRow(site, input.process[site] ?? { ...ZERO })
    ),
    // 未知 site 仍附在末尾,按成本降序
    ...Object.entries(input.process)
      .filter(([site]) => !known.has(site))
      .map(([site, s]) => toRow(site, s))
      .sort((a, b) => b.costUsd - a.costUsd),
  ]
  const total = sumUsage(rows)
  const daily = input.daily
    ? {
        day: input.day,
        costUsd: input.daily.costUsd,
        budgetUsd: input.daily.budgetUsd,
        rows: input.daily.rows.map((r) => ({
          site: r.site,
          label: siteLabel(r.site),
          count: r.count,
          costUsd: r.costUsd,
        })),
      }
    : null

  return {
    rows,
    total: { ...total, hitRatio: cacheHitRatio(total) },
    tools: {
      day: input.day,
      process: toolSection(input.toolProcess),
      daily: toolSection(
        input.daily ? groupDailyTools(input.daily.tools).agent : undefined
      ),
    },
    daily,
  }
}

/**
 * 读内存快照 + AppContext 持久化日表。
 * 上下文未就绪或日表读取失败时抛错,live provider 据此降级为 invalidate。
 */
export function getUsageView(): UsageView {
  const process = usageStats.snapshot()
  const toolProcess = toolStats.snapshot().agent
  const day = new Date().toISOString().slice(0, 10)
  const { cfg, repo } = getAppContext()
  return buildUsageView({
    process,
    toolProcess,
    day,
    daily: {
      costUsd: repo.usageDailyTotalCost(day),
      budgetUsd: cfg.usageBudgetUsd,
      rows: repo.usageDaily(day),
      tools: repo.toolStatsDaily(day),
    },
  })
}
