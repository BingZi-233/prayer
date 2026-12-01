import Link from "next/link"
import { LifeBuoy } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Notice } from "@/components/admin/notice"
import type { Overview, Status } from "@/components/live-provider"
import { CHANNEL_META } from "@/lib/core/chat/channel-meta"

// 首页待处理事项条:人工会话、通道异常、投递积压。
export function AlertsNotice({
  ov,
  s,
  outboxPending,
  outboxSending,
  outboxFailed,
}: {
  ov: Overview | null
  s: Status | null
  outboxPending: number
  outboxSending: number
  outboxFailed: number
}) {
  return (
    <Notice
      variant="warning"
      icon={<LifeBuoy className="size-4" />}
      title="有待处理事项"
      description="请尽快处理人工会话、通道连接或投递队列。"
    >
      {(ov?.humanSessions ?? 0) > 0 && (
        <Link
          href="/admin/handoff"
          className={buttonVariants({ variant: "outline", size: "sm" })}
          data-slot="button"
          data-variant="outline"
          data-size="sm"
        >
          人工会话 {ov!.humanSessions}
        </Link>
      )}
      {s?.channels.map(
        (c) =>
          (!c.connected || c.lastError) && (
            <Badge
              key={c.id}
              variant="destructive"
              className="h-auto max-w-full justify-start py-1 text-left break-words whitespace-normal"
            >
              {CHANNEL_META[c.id]?.label ?? c.id.toUpperCase()}{" "}
              {c.lastError ? "异常" : "未连接"}
              {c.lastError ? ` · ${c.lastError.slice(0, 40)}` : ""}
            </Badge>
          )
      )}
      {(outboxPending > 0 || outboxSending > 0 || outboxFailed > 0) && (
        <Badge variant={outboxFailed > 0 ? "destructive" : "secondary"}>
          投递队列 待发 {outboxPending} · 发送中 {outboxSending} · 失败{" "}
          {outboxFailed}
        </Badge>
      )}
    </Notice>
  )
}
