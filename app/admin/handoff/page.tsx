"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Eye, LifeBuoy, MessagesSquare, Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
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
import { DataState } from "@/components/admin/data-state"
import { Notice } from "@/components/admin/notice"
import { ChannelBadge } from "@/components/admin/sessions/channel-badge"
import type { ChannelFilter, Msg } from "@/components/admin/sessions/types"
import { clock, isCustomerRole } from "@/components/admin/sessions/utils"
import { useLiveQuery } from "@/components/admin/use-live-query"
import {
  sessionKeyParts,
  useGroupNames,
  useMemberNames,
} from "@/lib/core/chat/group-name"
import { formatHandoffWait, type SessionDto } from "@/lib/core/contracts/admin"
import { fetchApi } from "@/lib/core/http-client"
import type { LiveTopic } from "@/lib/core/live/topics"

const SESSIONS_TOPICS: readonly LiveTopic[] = ["sessions"]

const CHANNELS: { id: ChannelFilter; label: string }[] = [
  { id: "all", label: "全部渠道" },
  { id: "qq", label: "QQ" },
  { id: "qqbot", label: "QQ官方" },
  { id: "tg", label: "TG" },
]

export default function HandoffQueuePage() {
  const { data, error, loading, refresh } = useLiveQuery<SessionDto[]>(
    "/api/sessions",
    SESSIONS_TOPICS
  )
  const { label } = useGroupNames()
  const [query, setQuery] = useState("")
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  // 侧边抽屉快速预览对话记录(免跳页丢失队列位置)
  const [previewSess, setPreviewSess] = useState<SessionDto | null>(null)
  const [previewMsgs, setPreviewMsgs] = useState<Msg[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])

  const allHumanRows = useMemo(
    () =>
      (data ?? [])
        .filter((s) => s.humanMode)
        .sort(
          (a, b) =>
            (a.humanSince ?? a.updatedAt) - (b.humanSince ?? b.updatedAt)
        ),
    [data]
  )

  const memberName = useMemberNames(allHumanRows.map((r) => r.key))

  function sessionLabel(key: string): string {
    const nick = memberName(key)
    const base = label(key)
    if (!nick) return base
    const sep = " · "
    const i = base.lastIndexOf(sep)
    if (i < 0) return `${base}${sep}${nick}`
    return `${base.slice(0, i)}${sep}${nick}`
  }

  const rows = useMemo(() => {
    let list = allHumanRows
    if (channelFilter !== "all") {
      list = list.filter(
        (s) => (sessionKeyParts(s.key)?.channel ?? "qq") === channelFilter
      )
    }
    const q = query.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (s) =>
          s.key.toLowerCase().includes(q) ||
          sessionLabel(s.key).toLowerCase().includes(q) ||
          (s.lastQuestion ?? "").toLowerCase().includes(q)
      )
    }
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allHumanRows, channelFilter, query, label, memberName])

  const validKeys = useMemo(() => new Set(rows.map((r) => r.key)), [rows])
  const activeSelected = useMemo(
    () => [...selected].filter((k) => validKeys.has(k)),
    [selected, validKeys]
  )

  async function openPreview(sess: SessionDto) {
    setPreviewSess(sess)
    setPreviewMsgs([])
    setPreviewError(null)
    if (!sess.sessionId) return
    setPreviewLoading(true)
    try {
      const r = await fetchApi<Msg[]>(
        `/api/sessions/${encodeURIComponent(sess.sessionId)}`
      )
      if (r.ok) {
        setPreviewMsgs(r.data.filter((m) => m.role !== "tool" && m.text))
      } else {
        setPreviewError(r.error || "加载对话预览失败")
      }
    } finally {
      setPreviewLoading(false)
    }
  }

  async function resume(key: string) {
    setBusyKey(key)
    try {
      const r = await fetchApi<{ resumed: number }>("/api/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "resume_handoff", key }),
      })
      if (r.ok) {
        toast.success("已恢复自动答")
        setSelected((prev) => {
          const next = new Set(prev)
          next.delete(key)
          return next
        })
        if (previewSess?.key === key) setPreviewSess(null)
        await refresh({ force: true })
      } else {
        toast.error(r.error || "恢复失败")
      }
    } finally {
      setBusyKey(null)
    }
  }

  async function resumeBatch() {
    if (activeSelected.length === 0) return
    setBatchBusy(true)
    try {
      const r = await fetchApi<{ resumed: number }>("/api/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "resume_handoff_batch",
          keys: activeSelected,
        }),
      })
      if (r.ok) {
        toast.success(`已批量恢复 ${r.data.resumed} 个会话的自动答`)
        setSelected(new Set())
        await refresh({ force: true })
      } else {
        toast.error(r.error || "批量恢复失败")
      }
    } finally {
      setBatchBusy(false)
    }
  }

  const allChecked = rows.length > 0 && activeSelected.length === rows.length

  return (
    <PageShell>
      <PageHeader
        title="人工队列"
        description={`当前 ${allHumanRows.length} 个会话在人工接待。可快速预览对话记录，处理完成后单条或批量恢复自动答。`}
        actions={
          activeSelected.length > 0 ? (
            <Button
              size="sm"
              disabled={batchBusy}
              onClick={() => void resumeBatch()}
            >
              {batchBusy ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <LifeBuoy data-icon="inline-start" />
              )}
              批量恢复自动答 ({activeSelected.length})
            </Button>
          ) : undefined
        }
      />

      {allHumanRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {CHANNELS.map((c) => (
              <Button
                key={c.id}
                size="sm"
                variant={channelFilter === c.id ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => setChannelFilter(c.id)}
              >
                {c.label}
              </Button>
            ))}
          </div>
          <InputGroup className="w-full bg-background sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="搜索群名 / 昵称 / 问题…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="搜索人工队列"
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
          title="刷新队列失败"
          description={`${error}（当前展示最近一次成功数据）`}
        />
      )}

      <DataState
        loading={loading && !data}
        error={data ? null : error}
        empty={rows.length === 0}
        onRetry={refresh}
        emptyIcon={LifeBuoy}
        emptyTitle={allHumanRows.length === 0 ? "队列为空" : "无匹配人工会话"}
        emptyDescription={
          allHumanRows.length === 0
            ? "用户请求转人工或后台手动接管后会出现在此。"
            : "调整渠道筛选或清空搜索关键词。"
        }
        skeleton={<Skeleton className="h-40 w-full" />}
      >
        <TableShell minWidth="min-w-[780px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  checked={allChecked}
                  onCheckedChange={(checked) => {
                    if (checked) setSelected(new Set(rows.map((r) => r.key)))
                    else setSelected(new Set())
                  }}
                  aria-label="全选当前人工队列"
                />
              </TableHead>
              <TableHead>会话</TableHead>
              <TableHead>问题摘要</TableHead>
              <TableHead>状态与等待时长</TableHead>
              <TableHead>转人工时间</TableHead>
              <TableHead className="w-60">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const waitMin = r.humanSince
                ? Math.floor((now - r.humanSince) / 60_000)
                : 0
              const checked = selected.has(r.key)
              return (
                <TableRow key={r.key}>
                  <TableCell>
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) => {
                        setSelected((prev) => {
                          const copy = new Set(prev)
                          if (next) copy.add(r.key)
                          else copy.delete(r.key)
                          return copy
                        })
                      }}
                      aria-label={`选择会话 ${sessionLabel(r.key)}`}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <ChannelBadge sessionKey={r.key} />
                        <span className="text-sm font-medium">
                          {sessionLabel(r.key)}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-muted-foreground">
                        {r.key}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[340px]">
                    {r.lastQuestion ? (
                      <span className="line-clamp-2 text-sm">
                        {r.lastQuestion}
                      </span>
                    ) : (
                      <span className="text-sm text-muted-foreground italic">
                        暂无摘要
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge
                        variant={waitMin >= 15 ? "destructive" : "secondary"}
                        className="tabular-nums"
                      >
                        {formatHandoffWait(r.humanSince, now)}
                      </Badge>
                      {r.mode === "handoff_active" && (
                        <Badge variant="outline">群管已接话</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <RelativeTime ts={r.humanSince ?? r.updatedAt} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!r.sessionId}
                        onClick={() => void openPreview(r)}
                      >
                        <Eye data-icon="inline-start" />
                        预览
                      </Button>
                      <Link
                        href={`/admin/sessions?key=${encodeURIComponent(r.key)}&human=1`}
                        className={buttonVariants({
                          variant: "ghost",
                          size: "sm",
                        })}
                        data-slot="button"
                        data-variant="ghost"
                        data-size="sm"
                      >
                        <MessagesSquare data-icon="inline-start" />
                        详情
                      </Link>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyKey === r.key || batchBusy}
                        onClick={() => void resume(r.key)}
                      >
                        {busyKey === r.key ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <LifeBuoy data-icon="inline-start" />
                        )}
                        恢复自动答
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </TableShell>
      </DataState>

      <Sheet
        open={previewSess !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewSess(null)
        }}
      >
        <SheetContent className="flex w-full flex-col sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              {previewSess && <ChannelBadge sessionKey={previewSess.key} />}
              <span className="truncate">
                {previewSess ? sessionLabel(previewSess.key) : "对话预览"}
              </span>
            </SheetTitle>
            <SheetDescription>
              {previewSess?.lastQuestion || previewSess?.key}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
            <DataState
              loading={previewLoading}
              error={previewError}
              onRetry={() => previewSess && void openPreview(previewSess)}
              empty={previewMsgs.length === 0}
              emptyIcon={MessagesSquare}
              emptyTitle="暂无对话内容"
              emptyDescription="该会话尚无历史消息记录。"
              skeleton={<Skeleton className="h-32 w-full" />}
            >
              <div className="flex flex-col gap-2.5">
                {previewMsgs.slice(-20).map((m, idx) => {
                  const customer = isCustomerRole(m.role)
                  return (
                    <div
                      key={idx}
                      className="rounded-md border bg-muted/40 p-2.5 text-xs"
                    >
                      <div className="mb-1 flex items-center justify-between text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {customer ? "客户" : "机器人"}
                        </span>
                        <span>{clock(m.ts)}</span>
                      </div>
                      <p className="whitespace-pre-wrap">{m.text}</p>
                    </div>
                  )
                })}
              </div>
            </DataState>
          </div>
          {previewSess && (
            <div className="flex items-center justify-end gap-2 border-t p-4">
              <Link
                href={`/admin/sessions?key=${encodeURIComponent(previewSess.key)}&human=1`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <MessagesSquare data-icon="inline-start" />
                打开完整会话
              </Link>
              <Button
                size="sm"
                disabled={busyKey === previewSess.key}
                onClick={() => void resume(previewSess.key)}
              >
                {busyKey === previewSess.key ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <LifeBuoy data-icon="inline-start" />
                )}
                恢复自动答
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  )
}
