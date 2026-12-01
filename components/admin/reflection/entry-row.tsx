"use client"

import { useState } from "react"
import { Check, X, FileUp } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { RelativeTime } from "@/components/relative-time"
import { ItemCard } from "@/components/admin/item-card"
import { reviewBadge, reviewNoteLine } from "./review-label"
import type { Entry, EntryDetail } from "./types"

// 单条条目行:列表只带预览截断(SQL 内截断),首次展开才拉单条详情拿全文
// (摘要常驻 3 秒轮询,全文按需,避免响应到 MB 级)
export function EntryRow({
  e,
  acting,
  batchActing,
  selected,
  onSelect,
  onAct,
  groupName,
}: {
  e: Entry
  acting: number | null
  batchActing: "approve" | "reject" | null
  selected: boolean
  onSelect: (checked: boolean) => void
  onAct: (id: number, action: "approve" | "reject" | "promote") => void
  groupName: (id: number) => string
}) {
  const [detail, setDetail] = useState<EntryDetail | null>(null)
  const [pending, setPending] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const truncated = e.contentLen != null && e.contentLen > e.content.length
  const hasSource = Boolean(e.question || e.answer)
  const st = e.status ?? "approved"
  const badge = reviewBadge(e)
  const selectable = st === "pending"
  const groupLabel =
    e.groupId != null && e.groupId !== 0
      ? groupName(e.groupId)
      : e.chatId === "0"
        ? "全局"
        : e.chatId
          ? `${e.channel ? `${e.channel} ` : ""}${e.chatId}`
          : "全局"
  // 详情接口与列表同源,展开后以详情为准(列表是 3s 轮询,可能已更新)
  const noteLine = reviewNoteLine(detail ?? e)

  async function load() {
    if (detail || pending) return
    setPending(true)
    setErr(null)
    try {
      const r = await fetch(`/api/reflection/entries/${e.id}`).then((x) =>
        x.json()
      )
      if (r.ok) setDetail(r.data as EntryDetail)
      else setErr(r.error ?? "加载失败")
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "网络错误")
    } finally {
      setPending(false)
    }
  }

  return (
    <ItemCard
      meta={
        <>
          {selectable ? (
            <Checkbox
              checked={selected}
              disabled={acting != null || batchActing != null}
              onCheckedChange={(checked) => onSelect(Boolean(checked))}
              aria-label={`选择反思条目 ${e.id}`}
            />
          ) : null}
          <Badge variant="secondary">群 {groupLabel}</Badge>
          {st === "rejected" ? (
            <Badge variant="destructive">已驳回</Badge>
          ) : st === "promoted" ? (
            <Badge variant="outline">已升格</Badge>
          ) : st === "pending" ? (
            <Badge variant="secondary">待审</Badge>
          ) : (
            <Badge variant="default">已入库</Badge>
          )}
          {badge ? (
            <Badge variant={badge.variant} title={badge.title}>
              {badge.text}
            </Badge>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <span className="text-muted-foreground">时间</span>
            <RelativeTime ts={e.ts} />
          </span>
          <span className="ml-auto flex gap-1">
            {st !== "approved" && st !== "promoted" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={acting != null || batchActing != null}
                onClick={() => onAct(e.id, "approve")}
                title={st === "pending" ? "审核入库" : "恢复入库"}
                aria-label={st === "pending" ? "审核入库" : "恢复入库"}
              >
                <Check data-icon="inline-start" />
              </Button>
            )}
            {st !== "rejected" && st !== "promoted" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={acting != null || batchActing != null}
                onClick={() => onAct(e.id, "reject")}
                title="驳回"
                aria-label="驳回"
              >
                <X data-icon="inline-start" />
              </Button>
            )}
            {st === "approved" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={acting != null || batchActing != null}
                onClick={() => onAct(e.id, "promote")}
                title="升格为正式文档"
                aria-label="升格为正式文档"
              >
                <FileUp data-icon="inline-start" />
              </Button>
            )}
          </span>
        </>
      }
    >
      <div className="flex flex-col gap-1 text-sm">
        <p className="line-clamp-2 whitespace-pre-wrap">
          <span className="font-medium text-muted-foreground">问 → </span>
          {e.question?.trim() || "—"}
        </p>
        <p className="line-clamp-2 whitespace-pre-wrap">
          <span className="font-medium text-muted-foreground">答 → </span>
          {e.answer?.trim() || "—"}
        </p>
        <p className="line-clamp-2 whitespace-pre-wrap">
          <span className="font-medium text-muted-foreground">提炼 → </span>
          {e.content}
          {truncated ? "…" : ""}
        </p>
      </div>
      {(hasSource || truncated || noteLine) && (
        <details
          className="mt-2"
          onToggle={(ev) => {
            if (ev.currentTarget.open) void load()
          }}
        >
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {truncated && hasSource
              ? "全文与来源问答"
              : truncated
                ? "查看全文"
                : hasSource
                  ? "来源问答"
                  : "升格情况"}
          </summary>
          <div className="mt-1.5 flex flex-col gap-1 border-l-2 pl-2 text-xs">
            {noteLine && (
              <p className="whitespace-pre-wrap text-muted-foreground">
                {noteLine}
              </p>
            )}
            {truncated && (
              <p className="whitespace-pre-wrap">
                {err ? `加载失败:${err}` : (detail?.content ?? "加载中…")}
              </p>
            )}
            {(e.question || e.answer) && (
              <>
                {(detail?.question ?? e.question) && (
                  <p className="whitespace-pre-wrap">
                    <span className="text-muted-foreground">问:</span>
                    {detail?.question ?? e.question}
                  </p>
                )}
                {(detail?.answer ?? e.answer) && (
                  <p className="whitespace-pre-wrap">
                    <span className="text-muted-foreground">答:</span>
                    {detail?.answer ?? e.answer}
                  </p>
                )}
              </>
            )}
          </div>
        </details>
      )}
    </ItemCard>
  )
}
