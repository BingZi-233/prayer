"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { Search, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { MetricRows } from "@/components/admin/stat"
import { DataState } from "@/components/admin/data-state"
import { Notice } from "@/components/admin/notice"
import { useLiveQuery } from "@/components/admin/use-live-query"
import type { LiveTopic } from "@/lib/core/live/topics"
import { useGroupNames } from "@/lib/core/chat/group-name"
import { channelLabel } from "@/lib/core/chat/channel-labels"
import { fetchApi } from "@/lib/core/http-client"
import { formatDuration } from "@/lib/core/format-duration"
import type {
  GroupPolicy,
  Row,
  ActivityData,
} from "@/components/admin/groups/types"
import {
  triToBool,
  rowLabel,
  policyWritePayload,
} from "@/components/admin/groups/policy-payload"
import { useGroupPolicyForm } from "@/components/admin/groups/use-group-policy-form"
import { GroupTable } from "@/components/admin/groups/group-table"
import { PolicySheet } from "@/components/admin/groups/policy-sheet"

const GROUPS_TOPICS: readonly LiveTopic[] = ["groups"]

type StateFilter = "all" | "enabled" | "disabled" | "override"

const STATE_FILTERS: { id: StateFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "enabled", label: "已生效" },
  { id: "disabled", label: "未生效" },
  { id: "override", label: "独立策略" },
]

export default function GroupsPage() {
  const { data, error, loading, refresh } = useLiveQuery<ActivityData>(
    "/api/groups/activity",
    GROUPS_TOPICS
  )
  const { chatName } = useGroupNames()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [query, setQuery] = useState("")
  const [stateFilter, setStateFilter] = useState<StateFilter>("all")

  const form = useGroupPolicyForm()

  const rows = useMemo(() => data?.groups ?? [], [data?.groups])
  const globals = data?.globals

  const overrideCount = useMemo(
    () => rows.filter((r) => r.hasOverride).length,
    [rows]
  )
  const enabledCount = useMemo(
    () => rows.filter((r) => r.enabled).length,
    [rows]
  )

  const shownRows = useMemo(() => {
    let list = rows
    if (stateFilter === "enabled") list = list.filter((r) => r.enabled)
    else if (stateFilter === "disabled") list = list.filter((r) => !r.enabled)
    else if (stateFilter === "override")
      list = list.filter((r) => r.hasOverride)
    const q = query.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (r) =>
          r.chatId.toLowerCase().includes(q) ||
          r.policyKey.toLowerCase().includes(q) ||
          rowLabel(r, chatName).toLowerCase().includes(q)
      )
    }
    return list
  }, [rows, stateFilter, query, chatName])

  // 服务端原子修改 enabledChats，避免客户端 GET+PUT 并发读改写互相覆盖
  async function toggle(row: Row, enable: boolean) {
    setBusyKey(row.policyKey)
    try {
      const target = { channel: row.channel, chatId: row.chatId }
      const r = await fetchApi("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          enabledChatsPatch: enable ? { add: [target] } : { remove: [target] },
        }),
      })
      if (r.ok) {
        const label = `${channelLabel(row.channel)} · ${rowLabel(row, chatName)}`
        toast.success(enable ? `已生效: ${label}` : `已关闭: ${label}`)
        if (enable) {
          toast.message("用法提示", {
            description:
              "群内问 bot 请 @机器人(或引用回复机器人);重置请 @机器人 后发「重置」;转人工请 @机器人 后发「人工」。",
          })
        }
        await refresh({ force: true })
      } else {
        toast.error(r.error || "保存失败")
      }
    } finally {
      setBusyKey(null)
    }
  }

  async function savePolicy() {
    if (!form.editing) return
    setSavingPolicy(true)
    try {
      const policy: GroupPolicy = {}
      const pe = triToBool(form.proactiveTri)
      if (pe !== undefined) policy.proactiveEnabled = pe
      if (form.silenceMode === "custom") {
        const m = Number(form.silenceMin)
        const ms = Math.round(m * 60_000)
        if (!Number.isFinite(m) || ms < 30_000) {
          toast.error("自定义静默阈值至少为 0.5 分钟（30 秒）")
          return
        }
        policy.proactiveSilenceMs = ms
      }
      const nh = triToBool(form.handoffTri)
      if (nh !== undefined) policy.notifyAdminOnHandoff = nh

      const groupPolicies =
        Object.keys(policy).length === 0
          ? policyWritePayload(form.editing, null)
          : policyWritePayload(form.editing, policy)

      const r = await fetchApi("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ groupPolicies }),
      })
      if (r.ok) {
        toast.success(
          `已保存 ${channelLabel(form.editing.channel)} · ${rowLabel(form.editing, chatName)} 的策略`
        )
        form.closeEditor()
        await refresh({ force: true })
      } else {
        toast.error(r.error || "保存失败")
      }
    } finally {
      setSavingPolicy(false)
    }
  }

  async function clearPolicy(row: Row) {
    setBusyKey(row.policyKey)
    try {
      const r = await fetchApi("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          groupPolicies: policyWritePayload(row, null),
        }),
      })
      if (r.ok) {
        toast.success(
          `已恢复跟随全局: ${channelLabel(row.channel)} · ${rowLabel(row, chatName)}`
        )
        if (form.editing?.policyKey === row.policyKey) form.closeEditor()
        await refresh({ force: true })
      } else toast.error(r.error || "清除失败")
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <PageShell>
      <PageHeader
        title="生效会话"
        description="按会话开关机器人应答，并覆盖主动补位 / 转人工通知策略；未覆盖的项跟随全局，管理群只处理 !reset / !resume，不参与客服问答。"
      />

      <MetricRows
        items={[
          {
            label: "已生效会话",
            value: data ? `${enabledCount} / ${rows.length}` : "—",
            hint: "开启机器人自动应答的群聊或会话数量。",
          },
          {
            label: "全局主动补位",
            value: globals ? (globals.proactiveEnabled ? "开" : "关") : "—",
            hint: "可在配置页修改默认;单群可在此覆盖。",
          },
          {
            label: "全局静默阈值",
            value: globals ? formatDuration(globals.proactiveSilenceMs) : "—",
            hint: "无人应答超过此时长才补位。",
          },
          {
            label: "独立策略",
            value: data ? overrideCount : "—",
            hint: "覆盖了全局默认的会话数量。",
          },
        ]}
      />

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {STATE_FILTERS.map((f) => (
              <Button
                key={f.id}
                size="sm"
                variant={stateFilter === f.id ? "default" : "outline"}
                onClick={() => setStateFilter(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>
          <InputGroup className="w-full bg-background sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="搜索群名 / 会话 ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="搜索会话"
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-xs"
                  onClick={() => setQuery("")}
                  aria-label="清空搜索"
                >
                  <X />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
      )}

      {data && error && (
        <Notice
          variant="warning"
          title="刷新会话活动失败"
          description={`${error}（当前展示最近一次成功数据）`}
        />
      )}

      <DataState
        loading={loading && !data}
        error={data ? null : error}
        empty={shownRows.length === 0}
        onRetry={refresh}
        emptyIcon={Users}
        emptyTitle={rows.length === 0 ? "暂无会话活动" : "无匹配会话"}
        emptyDescription={
          rows.length === 0
            ? "生效会话有消息后会出现在这里。也可先在配置页勾选生效会话。"
            : "调整筛选状态或清空搜索关键词。"
        }
        skeleton={<Skeleton className="h-40 w-full" />}
      >
        <GroupTable
          rows={shownRows}
          name={chatName}
          busyKey={busyKey}
          onToggle={toggle}
          onClearPolicy={clearPolicy}
          onEdit={(r) => form.openEditor(r, globals)}
        />
      </DataState>

      <PolicySheet
        form={form}
        globals={globals}
        name={chatName}
        savingPolicy={savingPolicy}
        onSave={savePolicy}
        onClear={clearPolicy}
      />
    </PageShell>
  )
}
