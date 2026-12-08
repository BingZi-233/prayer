"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import {
  Zap,
  MessageSquareReply,
  User,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { VirtualList } from "@/components/admin/virtual-list"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { TableShell } from "@/components/admin/table-shell"
import { RelativeTime } from "@/components/relative-time"
import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { MetricRows } from "@/components/admin/stat"
import { SectionCard } from "@/components/admin/section-card"
import { ItemCard } from "@/components/admin/item-card"
import { DataState } from "@/components/admin/data-state"
import { Notice } from "@/components/admin/notice"
import { ChannelBadge } from "@/components/admin/sessions/channel-badge"
import { useLiveQuery } from "@/components/admin/use-live-query"
import type { LiveTopic } from "@/lib/core/live/topics"
import { useGroupNames } from "@/lib/core/chat/group-name"
import type { ChannelId } from "@/lib/core/chat/types"
import { fetchApi } from "@/lib/core/http-client"
import { formatDuration } from "@/lib/core/format-duration"

const GROUPS_TOPICS: readonly LiveTopic[] = ["groups"]

interface GroupRow {
  channel?: ChannelId
  chatId?: string
  policyKey?: string
  groupId: number
  enabled: boolean
  proactiveEnabled?: boolean
  cursor: number
  lagMs: number | null
  replyCount: number
  lastReplyTs: number | null
}
interface Reply {
  id: number
  channel?: ChannelId
  chatId?: string
  groupId: number
  userId: string | number
  question: string
  answer: string
  quality: "ok" | "bad" | null
  ts: number
}
interface Data {
  config: {
    enabled: boolean
    scanMs: number
    silenceMs: number
    maxPerScan: number
  }
  total: number
  groups: GroupRow[]
  replies: Reply[]
}

type QualityFilter = "all" | "unreviewed" | "ok" | "bad"

const QUALITY_FILTERS: { key: QualityFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "unreviewed", label: "待质检" },
  { key: "ok", label: "恰当" },
  { key: "bad", label: "不当" },
]

export default function ProactivePage() {
  const {
    data: d,
    error,
    loading,
    refresh,
  } = useLiveQuery<Data>("/api/proactive", GROUPS_TOPICS)
  const { name, chatName } = useGroupNames()
  const [busy, setBusy] = useState(false)
  const [marking, setMarking] = useState<number | null>(null)
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>("all")

  const filteredReplies = useMemo(() => {
    const all = d?.replies ?? []
    if (qualityFilter === "unreviewed") return all.filter((r) => !r.quality)
    if (qualityFilter === "ok") return all.filter((r) => r.quality === "ok")
    if (qualityFilter === "bad") return all.filter((r) => r.quality === "bad")
    return all
  }, [d?.replies, qualityFilter])

  async function toggleGlobal(enabled: boolean) {
    setBusy(true)
    try {
      const r = await fetchApi("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proactiveEnabled: enabled }),
      })
      if (r.ok) {
        toast.success(enabled ? "已启用主动回复" : "已关闭主动回复")
        await refresh({ force: true })
      } else toast.error(r.error || "保存失败")
    } finally {
      setBusy(false)
    }
  }

  async function mark(id: number, quality: "ok" | "bad") {
    setMarking(id)
    try {
      const r = await fetchApi("/api/proactive", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, quality }),
      })
      if (r.ok) {
        toast.success(quality === "ok" ? "已标为恰当" : "已标为不当")
        await refresh({ force: true })
      } else toast.error(r.error || "标记失败")
    } finally {
      setMarking(null)
    }
  }

  return (
    <PageShell>
      <PageHeader
        title="主动回复"
        description="生效会话里有人提问且长时间无人应答时，机器人会谨慎补位。"
        actions={
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">全局开关</span>
            <Switch
              checked={!!d?.config.enabled}
              disabled={busy || !d}
              onCheckedChange={(v) => void toggleGlobal(v)}
              aria-label="主动回复全局开关"
            />
          </div>
        }
      />

      <MetricRows
        items={[
          {
            label: "状态",
            value: !d ? "—" : d.config.enabled ? "已启用" : "已关闭",
            hint: "全局开关,可在右上角切换;单群可在生效会话页覆盖。",
          },
          {
            label: "静默阈值",
            value: d ? formatDuration(d.config.silenceMs) : "—",
            hint: "群内无人应答超过此时长,机器人才会补位。",
          },
          {
            label: "扫描周期",
            value: d ? formatDuration(d.config.scanMs) : "—",
            hint: "后台扫描未应答消息的间隔。",
          },
          {
            label: "单次上限",
            value: d ? d.config.maxPerScan : "—",
            hint: "每轮扫描最多补位的条数,防止刷屏。",
          },
        ]}
      />

      {d && error && (
        <Notice
          variant="warning"
          title="刷新主动回复失败"
          description={`${error}（当前展示最近一次成功数据）`}
        />
      )}

      <SectionCard
        title="每群进度"
        description="各生效会话的扫描进度与补位次数。"
      >
        <DataState
          loading={loading && !d}
          error={d ? null : error}
          empty={!d || d.groups.length === 0}
          onRetry={refresh}
          emptyIcon={Zap}
          emptyTitle="暂无生效群"
          emptyDescription="在配置页选择生效群并启用主动回复后，进度会显示在这里。"
          skeleton={<Skeleton className="h-40 w-full" />}
        >
          <TableShell minWidth="min-w-[660px]">
            <TableHeader>
              <TableRow>
                <TableHead>会话</TableHead>
                <TableHead>生效</TableHead>
                <TableHead>主动</TableHead>
                <TableHead>上次扫描</TableHead>
                <TableHead className="text-right">滞后</TableHead>
                <TableHead className="text-right">主动回复数</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d?.groups.map((g, idx) => {
                const channel = (g.channel ?? "qq") as ChannelId
                const chatId = g.chatId ?? String(g.groupId)
                const rowKey = g.policyKey ?? `${channel}:${chatId}:${idx}`
                return (
                  <TableRow key={rowKey}>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-1.5">
                        <ChannelBadge channel={channel} />
                        <span>{chatName(channel, chatId)}</span>
                      </span>
                    </TableCell>
                    <TableCell>
                      {g.enabled ? (
                        <Badge variant="default">生效</Badge>
                      ) : (
                        <Badge variant="outline">未生效</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {(g.proactiveEnabled ?? d.config.enabled) ? (
                        <Badge variant="default">开</Badge>
                      ) : (
                        <Badge variant="outline">关</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {g.cursor === 0 ? (
                        "未扫描"
                      ) : (
                        <RelativeTime ts={g.cursor} />
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {g.lagMs == null
                        ? "未扫描"
                        : g.lagMs > 0
                          ? formatDuration(g.lagMs)
                          : "0"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {g.replyCount}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </TableShell>
        </DataState>
      </SectionCard>

      <SectionCard
        title={`最近主动回复${d ? ` (${d.total})` : ""}`}
        description="标记回复质量以便评估主动补位准确率。"
        action={
          <div className="flex flex-wrap gap-1">
            {QUALITY_FILTERS.map((f) => (
              <Button
                key={f.key}
                size="sm"
                variant={qualityFilter === f.key ? "default" : "outline"}
                onClick={() => setQualityFilter(f.key)}
              >
                {f.label}
              </Button>
            ))}
          </div>
        }
      >
        <DataState
          loading={loading && !d}
          error={d ? null : error}
          empty={!d || filteredReplies.length === 0}
          onRetry={refresh}
          emptyIcon={MessageSquareReply}
          emptyTitle={
            (d?.replies.length ?? 0) === 0 ? "暂无主动回复" : "无匹配记录"
          }
          emptyDescription={
            (d?.replies.length ?? 0) === 0
              ? "机器人主动补位后，记录会显示在这里。"
              : "切换质检状态筛选查看其它记录。"
          }
          skeleton={<Skeleton className="h-40 w-full" />}
        >
          <VirtualList
            items={filteredReplies}
            getKey={(e) => e.id}
            gap={12}
            className="h-[420px] pr-3"
            renderItem={(e) => {
              const ch = e.channel
              const label =
                ch && e.chatId ? chatName(ch, e.chatId) : name(e.groupId)
              const busyRow = marking === e.id
              return (
                <ItemCard
                  meta={
                    <>
                      {ch && <ChannelBadge channel={ch} />}
                      <Badge variant="secondary">{label}</Badge>
                      <span className="flex items-center gap-1">
                        <User className="size-3" />
                        {e.userId}
                      </span>
                      <RelativeTime ts={e.ts} />
                      {e.quality === "ok" && (
                        <Badge variant="default">恰当</Badge>
                      )}
                      {e.quality === "bad" && (
                        <Badge variant="destructive">不当</Badge>
                      )}
                      <span className="ml-auto flex gap-1">
                        <Button
                          size="sm"
                          variant={e.quality === "ok" ? "secondary" : "ghost"}
                          className="h-7 px-2 text-xs"
                          disabled={busyRow}
                          onClick={() => void mark(e.id, "ok")}
                          aria-label="标为恰当"
                        >
                          {busyRow ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <ThumbsUp data-icon="inline-start" />
                          )}
                          恰当
                        </Button>
                        <Button
                          size="sm"
                          variant={
                            e.quality === "bad" ? "destructive" : "ghost"
                          }
                          className="h-7 px-2 text-xs"
                          disabled={busyRow}
                          onClick={() => void mark(e.id, "bad")}
                          aria-label="标为不当"
                        >
                          {busyRow ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <ThumbsDown data-icon="inline-start" />
                          )}
                          不当
                        </Button>
                      </span>
                    </>
                  }
                >
                  <p className="mb-1.5 line-clamp-2 text-xs whitespace-pre-wrap text-muted-foreground">
                    问:{e.question}
                  </p>
                  <p className="text-sm whitespace-pre-wrap">{e.answer}</p>
                </ItemCard>
              )
            }}
          />
        </DataState>
      </SectionCard>
    </PageShell>
  )
}
