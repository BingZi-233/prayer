/** /api/usage 的页面视图。route 未导出可复用类型，且 components 不得依赖 app/。 */
export interface UsageRow {
  site: string
  label: string
  count: number
  cacheRead: number
  cacheCreation: number
  input: number
  output: number
  costUsd: number
  hitRatio: number
}
export interface ToolRow {
  tool: string
  toolLabel: string
  runs: number
  calls: number
  perRun: number
}
export interface KbCoverageView {
  totalRuns: number
  groundedRuns: number
  searchRuns: number
  prefetchRuns: number
  ratio: number
}
export interface Usage {
  rows: UsageRow[]
  total: UsageRow
  daily?: { day: string; costUsd: number; budgetUsd: number } | null
  tools?: {
    day: string
    process: { rows: ToolRow[]; coverage: KbCoverageView }
    daily: { rows: ToolRow[]; coverage: KbCoverageView }
  }
}
