"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import {
  ScrollText,
  Copy,
  Pause,
  Play,
  SearchX,
  Search,
  ChevronRight,
  X,
} from "lucide-react"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/core/utils"
import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { DataState, EmptyState } from "@/components/admin/data-state"
import { MetricRows } from "@/components/admin/stat"
import { TableShell } from "@/components/admin/table-shell"
import { RelativeTime } from "@/components/relative-time"
import { useLiveQuery } from "@/components/admin/use-live-query"
import { appendLogEntries, asSeqEntries } from "@/lib/core/live/log-merge"
import type { LiveTopic } from "@/lib/core/live/topics"

const LOGS_TOPICS: readonly LiveTopic[] = ["logs"]
const INITIAL_VISIBLE_ROWS = 200
const VISIBLE_STEP = 200

interface Log {
  seq: number
  ts: number
  level: string
  msg: string
  scope?: string
  channel?: string
  chatId?: string
  /** @deprecated 用 channel+chatId */
  groupId?: number
  sessionKey?: string
  raw?: string
}

function chatLabel(l: Log): string {
  if (l.channel && l.chatId) return `${l.channel}:${l.chatId}`
  if (l.groupId != null) return `qq:${l.groupId}`
  return ""
}

const LEVEL_STYLE = {
  error: { badge: "destructive" as const },
  warn: { badge: "secondary" as const },
  info: { badge: "outline" as const },
}
const LEVEL_LABEL = {
  info: "信息",
  warn: "警告",
  error: "错误",
} as const
const levelStyle = (lv: string) =>
  LEVEL_STYLE[lv as keyof typeof LEVEL_STYLE] ?? LEVEL_STYLE.info

// 清洗 ANSI 转义序列
const ANSI = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*m", "g")
const stripAnsi = (s: string | undefined) => (s ?? "").replace(ANSI, "")

function searchBlob(l: Log): string {
  return [
    l.msg,
    l.raw,
    l.scope,
    l.sessionKey,
    chatLabel(l),
    l.channel,
    l.chatId,
    l.groupId != null ? String(l.groupId) : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
}

function formatExport(l: Log): string {
  const bits = [
    new Date(l.ts).toLocaleString(),
    l.level.toUpperCase(),
    l.msg,
    l.scope ? `scope=${l.scope}` : "",
    chatLabel(l) ? `会话=${chatLabel(l)}` : "",
    l.sessionKey ? `session=${l.sessionKey}` : "",
    l.raw && l.raw !== l.msg ? `原始: ${l.raw}` : "",
  ].filter(Boolean)
  return bits.join(" | ")
}

function mergeLogs(baseline: Log[] | null, incoming: unknown[]): Log[] {
  return appendLogEntries(
    asSeqEntries<Log>(baseline),
    asSeqEntries<Log>(incoming)
  )
}

function rowKey(l: Log): string {
  return `s${l.seq}`
}

export default function LogsPage() {
  const { data, error, loading, refresh } = useLiveQuery<Log[]>(
    "/api/logs",
    LOGS_TOPICS,
    { mergeAppend: mergeLogs }
  )
  const logs = useMemo(() => data ?? [], [data])
  const [levels, setLevels] = useState<Set<string>>(
    new Set(["info", "warn", "error"])
  )
  const [query, setQuery] = useState("")
  const [paused, setPaused] = useState(false)
  const [frozenLogs, setFrozenLogs] = useState<Log[] | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_ROWS)

  const activeLogs = paused && frozenLogs ? frozenLogs : logs

  const bufferedCount = useMemo(() => {
    if (!paused || !frozenLogs || frozenLogs.length === 0) return 0
    const lastFrozenSeq = frozenLogs[frozenLogs.length - 1].seq
    let count = 0
    for (let i = logs.length - 1; i >= 0; i--) {
      if (logs[i].seq > lastFrozenSeq) count += 1
      else break
    }
    return count
  }, [paused, frozenLogs, logs])

  const shown = useMemo(
    () =>
      activeLogs
        .map((l) => ({
          ...l,
          msg: stripAnsi(l.msg),
          raw: l.raw ? stripAnsi(l.raw) : l.raw,
        }))
        .filter((l) => levels.has(l.level))
        .filter(
          (l) => !query.trim() || searchBlob(l).includes(query.toLowerCase())
        ),
    [activeLogs, levels, query]
  )

  // 最新日志排在最前，与管理审计「最近终结记录」一致
  const newestFirst = useMemo(() => [...shown].reverse(), [shown])
  const visibleRows = useMemo(
    () => newestFirst.slice(0, visibleLimit),
    [newestFirst, visibleLimit]
  )
  const hasAnyScope = useMemo(
    () => visibleRows.some((l) => Boolean(l.scope)),
    [visibleRows]
  )
  const hasAnySession = useMemo(
    () => visibleRows.some((l) => Boolean(chatLabel(l) || l.sessionKey)),
    [visibleRows]
  )

  const warnCount = useMemo(
    () => activeLogs.filter((l) => l.level === "warn").length,
    [activeLogs]
  )
  const errorCount = useMemo(
    () => activeLogs.filter((l) => l.level === "error").length,
    [activeLogs]
  )

  function togglePause() {
    if (paused) {
      setPaused(false)
      setFrozenLogs(null)
    } else {
      setFrozenLogs(logs)
      setPaused(true)
    }
  }

  function toggleLevel(lv: string) {
    setLevels((prev) => {
      const next = new Set(prev)
      if (next.has(lv)) next.delete(lv)
      else next.add(lv)
      return next
    })
  }

  function toggleRow(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function copyAll() {
    const text = newestFirst.map(formatExport).join("\n")
    navigator.clipboard.writeText(text).then(
      () => toast.success(`已复制 ${newestFirst.length} 条`),
      () => toast.error("复制失败")
    )
  }

  return (
    <PageShell>
      <PageHeader
        title="运行日志"
        description={`按最近时间倒序展示运行日志，内存保留最近 2000 条，重启后清空${paused ? "（已冻结快照）" : ""}。`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={togglePause}>
              {paused ? (
                <Play data-icon="inline-start" />
              ) : (
                <Pause data-icon="inline-start" />
              )}
              {paused
                ? `恢复实时${bufferedCount > 0 ? ` (+${bufferedCount})` : ""}`
                : "暂停刷新"}
            </Button>
            <Button variant="outline" onClick={copyAll} disabled={shown.length === 0}>
              <Copy data-icon="inline-start" />
              复制
            </Button>
          </div>
        }
      />

      <MetricRows
        items={[
          {
            label: "可见日志",
            value: data ? `${shown.length} / ${activeLogs.length}` : "—",
            hint: "内存环形缓冲区最多保留最近 2000 条。",
          },
          {
            label: "警告",
            value: data ? warnCount : "—",
            warn: warnCount > 0,
          },
          {
            label: "错误",
            value: data ? errorCount : "—",
            warn: errorCount > 0,
          },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="搜索来源 / 群 / 文案…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索运行日志"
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
        {(["info", "warn", "error"] as const).map((lv) => {
          const on = levels.has(lv)
          return (
            <Badge
              key={lv}
              variant={on ? levelStyle(lv).badge : "outline"}
              render={
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleLevel(lv)}
                />
              }
              className={cn("cursor-pointer select-none", !on && "opacity-45")}
            >
              {LEVEL_LABEL[lv]}
            </Badge>
          )
        })}
      </div>

      <DataState
        loading={loading}
        error={error}
        empty={logs.length === 0}
        onRetry={refresh}
        emptyIcon={ScrollText}
        emptyTitle="暂无日志"
        emptyDescription="服务运行后会输出日志。"
        skeleton={<Skeleton className="h-72 w-full" />}
      >
        {shown.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title="无匹配日志"
            description="调整级别过滤或搜索关键词。"
          />
        ) : (
          <div className="flex flex-col gap-3">
            <TableShell minWidth="min-w-[720px]">
              <caption className="sr-only">最近运行日志</caption>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">时间（本地）</TableHead>
                  <TableHead className="w-16">级别</TableHead>
                  {hasAnyScope && <TableHead className="w-44">来源</TableHead>}
                  <TableHead>内容</TableHead>
                  {hasAnySession && (
                    <TableHead className="w-52">关联会话</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((l) => {
                  const key = rowKey(l)
                  const hasRaw = Boolean(l.raw && l.raw !== l.msg)
                  const open = expanded.has(key)
                  const chat = chatLabel(l)

                  return (
                    <TableRow key={key}>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        <RelativeTime ts={l.ts} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={levelStyle(l.level).badge}>
                          {LEVEL_LABEL[l.level as keyof typeof LEVEL_LABEL] ??
                            l.level}
                        </Badge>
                      </TableCell>
                      {hasAnyScope && (
                        <TableCell className="max-w-44 truncate whitespace-nowrap">
                          {l.scope ? (
                            <code
                              title={l.scope}
                              className="font-mono text-[11px] text-muted-foreground"
                            >
                              {l.scope}
                            </code>
                          ) : null}
                        </TableCell>
                      )}
                      <TableCell className="max-w-[560px]">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-2">
                            <span
                              title={l.msg}
                              className={cn(
                                "min-w-0 flex-1 truncate",
                                l.level === "error"
                                  ? "font-medium text-foreground"
                                  : "text-foreground/90"
                              )}
                            >
                              {l.msg}
                            </span>
                            {hasRaw && (
                              <button
                                type="button"
                                onClick={() => toggleRow(key)}
                                aria-label={
                                  open ? "收起原始日志" : "查看原始日志"
                                }
                                className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                              >
                                <ChevronRight
                                  className={cn(
                                    "size-3.5 transition-transform",
                                    open && "rotate-90"
                                  )}
                                />
                              </button>
                            )}
                          </div>
                          {hasRaw && open && (
                            <pre className="bg-muted/80 text-muted-foreground max-h-40 overflow-auto rounded-md p-2.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap">
                              {l.raw}
                            </pre>
                          )}
                        </div>
                      </TableCell>
                      {hasAnySession && (
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          <div className="flex items-center gap-1.5">
                            {chat ? (
                              <span className="font-mono text-[11px] text-foreground/80">
                                {chat}
                              </span>
                            ) : null}
                            {l.sessionKey ? (
                              <Link
                                href={`/admin/sessions?key=${encodeURIComponent(l.sessionKey)}`}
                                className="max-w-32 truncate font-mono text-[11px] text-primary underline-offset-4 hover:underline"
                              >
                                {l.sessionKey}
                              </Link>
                            ) : null}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  )
                })}
              </TableBody>
            </TableShell>

            {newestFirst.length > visibleLimit && (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  当前展示最新 {visibleRows.length} 条，共 {newestFirst.length} 条匹配日志
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setVisibleLimit((n) => n + VISIBLE_STEP)}
                >
                  再加载 {Math.min(VISIBLE_STEP, newestFirst.length - visibleLimit)} 条
                </Button>
              </div>
            )}
          </div>
        )}
      </DataState>
    </PageShell>
  )
}
