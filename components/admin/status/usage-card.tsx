import { Gauge } from "lucide-react"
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
import { DataState, EmptyState } from "@/components/admin/data-state"
import { kfmt, pct } from "./format"
import type { Usage } from "./types"

/** 单元格:累计值 + 同行 muted 的单次均值(防把进程累计误读成单次量) */
function TokenCell({ total, count }: { total: number; count: number }) {
  return (
    <>
      {kfmt(total)}
      <span className="ml-1 text-[11px] text-muted-foreground">
        均 {kfmt(total / Math.max(count, 1))}
      </span>
    </>
  )
}

// 模型用量表:本次运行累计 + 今日已记账。
export function UsageCard({
  usage,
  usageError,
  usageLoading,
  refreshUsage,
}: {
  usage: Usage | null
  usageError: string | null
  usageLoading: boolean
  refreshUsage: () => void
}) {
  return (
    <SectionCard
      title="模型用量"
      description={
        usage?.daily
          ? `本次运行累计（token 列下方为单次调用均值）；今日已记账 $${usage.daily.costUsd.toFixed(4)}${usage.daily.budgetUsd > 0 ? ` / 预算 $${usage.daily.budgetUsd}` : ""}。`
          : "按调用点统计本次运行用量，token 列下方为单次调用均值。重启后内存计数清零，日汇总仍保留。"
      }
      action={
        usage ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="tabular-nums">
              命中 {pct(usage.total.hitRatio)}
            </Badge>
            <Badge variant="outline" className="tabular-nums">
              ${usage.total.costUsd.toFixed(4)}
            </Badge>
            <Badge variant="outline" className="tabular-nums">
              {usage.total.count} 次
            </Badge>
          </div>
        ) : undefined
      }
    >
      <DataState
        loading={usageLoading}
        error={usageError}
        empty={usage?.rows.length === 0}
        onRetry={refreshUsage}
        emptyIcon={Gauge}
        emptyTitle="暂无模型用量"
        emptyDescription="服务产生模型调用后，这里会显示按调用点汇总的用量。"
        skeleton={
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-24" />
            ))}
          </div>
        }
      >
        {usage ? (
          <TableShell minWidth="min-w-[44rem]">
            <TableHeader>
              <TableRow>
                <TableHead>调用点</TableHead>
                <TableHead className="text-right">次数</TableHead>
                <TableHead className="text-right">命中率</TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  缓存命中/写入
                </TableHead>
                <TableHead className="hidden text-right md:table-cell">
                  未缓存输入
                </TableHead>
                <TableHead className="hidden text-right md:table-cell">
                  输出
                </TableHead>
                <TableHead className="text-right">成本($)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usage.rows.map((r) => (
                <TableRow key={r.site}>
                  <TableCell className="font-medium whitespace-nowrap">
                    {r.label}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.count}
                  </TableCell>
                  <TableCell className="text-right">
                    <Badge
                      variant={r.hitRatio >= 0.8 ? "default" : "secondary"}
                    >
                      {pct(r.hitRatio)}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {kfmt(r.cacheRead)} / {kfmt(r.cacheCreation)}
                    <div className="text-xs text-muted-foreground">
                      均 {kfmt(r.cacheRead / Math.max(r.count, 1))}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    <TokenCell total={r.input} count={r.count} />
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    <TokenCell total={r.output} count={r.count} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.costUsd.toFixed(4)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-medium">
                <TableCell>合计</TableCell>
                <TableCell className="text-right tabular-nums">
                  {usage.total.count}
                </TableCell>
                <TableCell className="text-right">
                  <Badge variant="secondary">{pct(usage.total.hitRatio)}</Badge>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">
                  {kfmt(usage.total.cacheRead)} /{" "}
                  {kfmt(usage.total.cacheCreation)}
                  <div className="text-xs font-normal text-muted-foreground">
                    均{" "}
                    {kfmt(
                      usage.total.cacheRead / Math.max(usage.total.count, 1)
                    )}
                  </div>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">
                  <TokenCell
                    total={usage.total.input}
                    count={usage.total.count}
                  />
                </TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">
                  <TokenCell
                    total={usage.total.output}
                    count={usage.total.count}
                  />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {usage.total.costUsd.toFixed(4)}
                </TableCell>
              </TableRow>
            </TableBody>
          </TableShell>
        ) : (
          <EmptyState
            icon={Gauge}
            title="暂无模型用量"
            description="服务产生模型调用后，这里会显示按调用点汇总的用量。"
          />
        )}
      </DataState>
    </SectionCard>
  )
}
