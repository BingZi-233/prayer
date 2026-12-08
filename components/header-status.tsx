"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { LogOut, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { useLive, type ChannelStatusView } from "@/components/live-provider"
import { ThemeToggle } from "@/components/theme-toggle"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DEFAULT_BRAND } from "@/lib/core/brand"
import { channelLabel } from "@/lib/core/chat/channel-labels"
import {
  RUNTIME_STATE_LABEL,
  isRuntimeOfflineState,
} from "@/lib/core/contracts/admin"
import { fetchApi } from "@/lib/core/http-client"

export function HeaderStatus() {
  const router = useRouter()
  const {
    status,
    overview,
    statusError,
    overviewError,
    liveState,
    lastUpdated,
    refresh,
  } = useLive()
  const [now, setNow] = useState(() => Date.now())
  const [loggingOut, setLoggingOut] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const brandName = overview?.brandName?.trim() || DEFAULT_BRAND.name
  const channels: ChannelStatusView[] = status?.channels ?? []
  const offline = isRuntimeOfflineState(status?.state)

  const parts: string[] = []
  if (status) parts.push(RUNTIME_STATE_LABEL[status.state] ?? status.state)
  for (const ch of channels) {
    const label = channelLabel(ch.id)
    const err = "lastError" in ch && !!ch.lastError
    const stateText =
      ch.connected && !err
        ? "已连接"
        : err
          ? "异常"
          : offline
            ? "未运行"
            : "断开"
    parts.push(`${label} ${stateText}`)
  }
  if (lastUpdated) {
    const sec = Math.max(0, Math.floor((now - lastUpdated) / 1000))
    parts.push(`刷新于 ${sec}s 前`)
  } else if (statusError || overviewError) {
    parts.push(statusError || overviewError || "状态读取异常")
  }

  async function handleManualRefresh() {
    setRefreshing(true)
    try {
      await refresh()
    } finally {
      setRefreshing(false)
    }
  }

  async function handleLogout() {
    setLoggingOut(true)
    try {
      const r = await fetchApi("/api/auth/login", { method: "DELETE" })
      if (r.ok) {
        toast.success("已退出登录")
        router.replace("/login")
      } else {
        toast.error(r.error || "退出登录失败")
      }
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <div className="min-w-0" suppressHydrationWarning>
        <div className="flex items-center gap-2">
          <p className="truncate text-xs font-medium">
            {brandName} · 客服 Agent
          </p>
          {liveState === "degraded" && (
            <Badge
              variant="secondary"
              className="h-4 px-1.5 text-[0.625rem]"
              title="实时推送连接断开，已自动降级为 30 秒轮询刷新"
            >
              轮询降级
            </Badge>
          )}
          {liveState === "reconnecting" && (
            <Badge
              variant="outline"
              className="h-4 px-1.5 text-[0.625rem]"
              title="正在重新连接实时推送通道"
            >
              重连中
            </Badge>
          )}
          {liveState === "unauthorized" && (
            <Badge variant="destructive" className="h-4 px-1.5 text-[0.625rem]">
              登录已过期
            </Badge>
          )}
        </div>
        <p className="truncate text-[0.6875rem] text-muted-foreground">
          {parts.length > 0 ? parts.join(" · ") : "加载状态中…"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {(liveState === "degraded" || statusError || overviewError) && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={refreshing}
            onClick={handleManualRefresh}
            title="立即刷新运行状态"
          >
            <RefreshCw
              data-icon="inline-start"
              className={refreshing ? "size-3.5 animate-spin" : "size-3.5"}
            />
            刷新
          </Button>
        )}
        <ThemeToggle />
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground"
          disabled={loggingOut}
          onClick={handleLogout}
          title="退出后台登录"
        >
          <LogOut data-icon="inline-start" className="size-3.5" />
          <span className="hidden sm:inline">退出</span>
        </Button>
      </div>
    </div>
  )
}
