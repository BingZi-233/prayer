import { RelativeTime } from "@/components/relative-time"
import { StatCard, StatGrid } from "@/components/admin/stat"
import type { Overview, Status } from "@/components/live-provider"
import { pct } from "./format"
import { statusLabel } from "./helpers"

// 首页四张核心 KPI 卡。
export function OverviewStats({
  s,
  ov,
  statusLoading = false,
  overviewLoading = false,
}: {
  s: Status | null
  ov: Overview | null
  statusLoading?: boolean
  overviewLoading?: boolean
}) {
  const m = ov?.metrics
  return (
    <StatGrid>
      <StatCard
        label="运行状态"
        loading={!s && statusLoading}
        value={s ? statusLabel(s.state) : "—"}
        hint={
          s?.bootedAt ? (
            <>
              启动于 <RelativeTime ts={s.bootedAt} /> ·{" "}
              {s.ready ? "就绪" : "未就绪"}
            </>
          ) : (
            "后台 Agent 进程状态。"
          )
        }
        warn={s?.state === "error" || s?.state === "degraded"}
      />
      <StatCard
        label="活动会话"
        loading={!s && statusLoading}
        value={s?.sessionCount ?? "—"}
        hint={`其中人工接待 ${s?.handoffQueue ?? ov?.humanSessions ?? 0} 个。`}
      />
      <StatCard
        label="生效会话"
        loading={!ov && overviewLoading}
        value={ov?.enabledChats ?? "—"}
        hint="启用机器人应答的会话数量。"
      />
      <StatCard
        label="自动解决率"
        loading={!ov && overviewLoading}
        value={m?.autoResolutionRate != null ? pct(m.autoResolutionRate) : "—"}
        hint="自动答 ÷ (自动答 + 主动补位 + 转人工 + 用户可见错误；后台错误单列)。"
      />
    </StatGrid>
  )
}
