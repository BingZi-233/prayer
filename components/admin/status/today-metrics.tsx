import { MetricRows } from "@/components/admin/stat"
import type { Overview, Status } from "@/components/live-provider"
import { CHANNEL_IDS } from "@/lib/core/chat/types"
import { formatBytes } from "./format"
import { channelMetric } from "./helpers"

// 通道与今日结果密集指标行。
export function TodayMetrics({
  s,
  ov,
}: {
  s: Status | null
  ov: Overview | null
}) {
  const m = ov?.metrics
  const outboxPending = m?.outbox?.pending ?? 0
  const outboxFailed = m?.outbox?.failed ?? 0
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">
          通道与系统状态
        </h2>
        <MetricRows
          items={[
            ...CHANNEL_IDS.map((id) => channelMetric(s, id)),
            {
              label: "投递队列",
              value: m?.outbox
                ? `${m.outbox.pending + m.outbox.sending} 待处理 / ${m.outbox.failed} 失败`
                : "—",
              hint: "持久化 outbox 的当前积压；失败项会按退避重试。",
              warn: outboxFailed > 0 || outboxPending > 0,
            },
            {
              label: "今日成本",
              value: m ? `$${m.usageCostUsd.toFixed(4)}` : "—",
              hint: m?.usageBudgetUsd
                ? `预算 $${m.usageBudgetUsd}。`
                : "今日 0 点起累计的模型调用费用。",
            },
            {
              label: "知识条目",
              value: ov?.reflectionCount ?? "—",
              hint: "自学习知识条目总数(含待审)。",
            },
            {
              label: "待审反思",
              value: ov?.reflectionPendingCount ?? "—",
              hint: "新沉淀的知识需人工审核入库后才会被检索。",
              warn: (ov?.reflectionPendingCount ?? 0) > 0,
            },
            {
              label: "数据库体积",
              value: m?.storage
                ? formatBytes(m.storage.dbBytes + m.storage.walBytes)
                : "—",
              hint: m?.storage
                ? `主库 ${formatBytes(m.storage.dbBytes)} · WAL ${formatBytes(m.storage.walBytes)}。`
                : "读取数据库文件体积失败。",
              warn: (m?.storage?.walBytes ?? 0) > 100 * 1024 * 1024,
            },
          ]}
        />
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">
          今日业务结果（今日 0 点起累计）
        </h2>
        <MetricRows
          items={[
            { label: "自动答", value: m?.auto ?? "—" },
            { label: "主动补位", value: m?.proactive ?? "—" },
            {
              label: "转人工",
              value: m?.handoff ?? "—",
              warn: (m?.handoff ?? 0) > 0,
            },
            {
              label: "错误",
              value: m?.error ?? "—",
              warn: (m?.error ?? 0) > 0,
            },
            {
              label: "后台错误",
              value: m?.operationalErrors ?? "—",
              hint: "后台任务/通道运维错误，不计入自动解决率。",
              warn: (m?.operationalErrors ?? 0) > 0,
            },
            { label: "意图拦截", value: m?.blocked ?? "—" },
            { label: "主动跳过", value: m?.proactiveSilent ?? "—" },
            {
              label: "标为不当",
              value: m?.proactiveBad ?? "—",
              warn: (m?.proactiveBad ?? 0) > 0,
            },
          ]}
        />
      </div>
    </div>
  )
}
