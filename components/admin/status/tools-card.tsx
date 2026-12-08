import { Wrench } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { SectionCard } from "@/components/admin/section-card"
import { TableShell } from "@/components/admin/table-shell"
import { DataState } from "@/components/admin/data-state"
import { pct } from "./format"
import type { Usage } from "./types"

// 主客服工具调用表 + 知识库覆盖率。
export function ToolsCard({
  usage,
  usageError = null,
  usageLoading = false,
  refreshUsage,
}: {
  usage: Usage | null
  usageError?: string | null
  usageLoading?: boolean
  refreshUsage?: () => void
}) {
  return (
    <SectionCard
      title="工具调用"
      description={
        usage?.tools
          ? `主客服本次运行的工具使用；今日已记账 ${usage.tools.daily.coverage.totalRuns} 轮。`
          : "主客服每轮回答用到的工具。"
      }
      action={
        usage?.tools ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={
                usage.tools.process.coverage.ratio >= 0.9
                  ? "default"
                  : usage.tools.process.coverage.ratio >= 0.7
                    ? "secondary"
                    : "destructive"
              }
              className="tabular-nums"
            >
              知识库覆盖 {pct(usage.tools.process.coverage.ratio)}
            </Badge>
            <span className="text-xs text-muted-foreground tabular-nums">
              {usage.tools.process.coverage.groundedRuns}/
              {usage.tools.process.coverage.totalRuns} 轮
            </span>
            <Badge variant="outline" className="tabular-nums">
              其中 kb_search{" "}
              {pct(
                usage.tools.process.coverage.searchRuns /
                  Math.max(usage.tools.process.coverage.totalRuns, 1)
              )}
            </Badge>
          </div>
        ) : undefined
      }
    >
      <DataState
        loading={usageLoading && !usage?.tools}
        error={usage?.tools ? null : usageError}
        empty={!usage?.tools || usage.tools.process.rows.length === 0}
        onRetry={refreshUsage}
        emptyIcon={Wrench}
        emptyTitle="暂无工具调用"
        emptyDescription="本次运行还没有工具调用记录。"
        skeleton={
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-24" />
            ))}
          </div>
        }
      >
        {usage?.tools ? (
          <TableShell minWidth="min-w-[520px]">
            <TableHeader>
              <TableRow>
                <TableHead>工具</TableHead>
                <TableHead className="text-right">出现轮次</TableHead>
                <TableHead className="text-right">调用次数</TableHead>
                <TableHead className="text-right">每轮均次</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usage.tools.process.rows.map((r) => (
                <TableRow key={r.tool}>
                  <TableCell className="font-medium whitespace-nowrap">
                    {r.toolLabel}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.runs}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.calls}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.perRun.toFixed(1)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableShell>
        ) : null}
      </DataState>
    </SectionCard>
  )
}
