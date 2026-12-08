"use client"

import { useState } from "react"
import { Check, X, FileUp } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Spinner } from "@/components/ui/spinner"
import { RelativeTime } from "@/components/relative-time"
import { ItemCard } from "@/components/admin/item-card"
import { ChannelBadge } from "@/components/admin/sessions/channel-badge"
import type { ChannelId } from "@/lib/core/chat/types"
import { fetchApi } from "@/lib/core/http-client"
import { reviewBadge, reviewNoteLine } from "./review-label"
import type { Entry, EntryDetail } from "./types"

export function EntryRow({
  e,
  acting,
  batchActing,
  selected,
  onSelect,
  onAct,
  groupName,
  chatName,
}: {
  e: Entry
  acting: number | null
  batchActing: "approve" | "reject" | null
  selected: boolean
  onSelect: (checked: boolean) => void
  onAct: (id: number, action: "approve" | "reject" | "promote") => void
  groupName: (id: number) => string
  chatName?: (channel: ChannelId, chatId: string) => string
}) {
  const [detail, setDetail] = useState<EntryDetail | null>(null)
  const [detailSig, setDetailSig] = useState<string>("")
  const [pending, setPending] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const currentSig = `${e.status ?? ""}:${e.reviewState ?? ""}:${e.reviewAttempts ?? 0}:${e.reviewNote ?? ""}`
  const validDetail = detail && detailSig === currentSig ? detail : null

  const truncated = e.contentLen != null && e.contentLen > e.content.length
  const hasSource = Boolean(e.question || e.answer)
  const st = e.status ?? "approved"
  const badge = reviewBadge(e)
  const selectable = st === "pending"
  const isThisRowActing = acting === e.id

  const channel = (e.channel as ChannelId | undefined) ?? undefined
  const groupLabel =
    channel && e.chatId && e.chatId !== "0" && chatName
      ? chatName(channel, e.chatId)
      : e.groupId != null && e.groupId !== 0
        ? groupName(e.groupId)
        : e.chatId === "0"
          ? "全局"
          : e.chatId
            ? `${e.channel ? `${e.channel} ` : ""}${e.chatId}`
            : "全局"

  const noteLine = reviewNoteLine(validDetail ?? e)

  async function load() {
    if (validDetail || pending) return
    setPending(true)
    setErr(null)
    try {
      const r = await fetchApi<EntryDetail>(`/api/reflection/entries/${e.id}`)
      if (r.ok) {
        setDetail(r.data)
        setDetailSig(currentSig)
      } else {
        setErr(r.error ?? "加载失败")
      }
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
          {channel && e.chatId && e.chatId !== "0" ? (
            <ChannelBadge channel={channel} />
          ) : null}
          <Badge variant="secondary">{groupLabel}</Badge>
          {st === "rejected" ? (
            <Badge variant="destructive">已驳回</Badge>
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
          <span className="ml-auto flex flex-wrap gap-1">
            {st !== "approved" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={acting != null || batchActing != null}
                onClick={() => onAct(e.id, "approve")}
                title={st === "pending" ? "审核入库" : "恢复入库"}
                aria-label={st === "pending" ? "审核入库" : "恢复入库"}
              >
                {isThisRowActing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Check data-icon="inline-start" />
                )}
                {st === "pending" ? "入库" : "恢复"}
              </Button>
            )}
            {st !== "rejected" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={acting != null || batchActing != null}
                onClick={() => onAct(e.id, "reject")}
                title="驳回"
                aria-label="驳回"
              >
                {isThisRowActing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <X data-icon="inline-start" />
                )}
                驳回
              </Button>
            )}
            {st === "approved" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={acting != null || batchActing != null}
                onClick={() => onAct(e.id, "promote")}
                title="升格为正式文档"
                aria-label="升格为正式文档"
              >
                {isThisRowActing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <FileUp data-icon="inline-start" />
                )}
                {isThisRowActing ? "升格中…" : "升格"}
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
                {err ? `加载失败:${err}` : (validDetail?.content ?? "加载中…")}
              </p>
            )}
            {(e.question || e.answer) && (
              <>
                {(validDetail?.question ?? e.question) && (
                  <p className="whitespace-pre-wrap">
                    <span className="text-muted-foreground">问:</span>
                    {validDetail?.question ?? e.question}
                  </p>
                )}
                {(validDetail?.answer ?? e.answer) && (
                  <p className="whitespace-pre-wrap">
                    <span className="text-muted-foreground">答:</span>
                    {validDetail?.answer ?? e.answer}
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
