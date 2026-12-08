"use client"

import { useState } from "react"
import { toast } from "sonner"
import { RotateCw, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { Notice } from "@/components/admin/notice"
import { useLiveQuery } from "@/components/admin/use-live-query"
import type { LiveTopic } from "@/lib/core/live/topics"
import { fetchApi } from "@/lib/core/http-client"
import { useLive } from "@/components/live-provider"
import { AlertsNotice } from "@/components/admin/status/alerts-notice"
import { OverviewStats } from "@/components/admin/status/overview-stats"
import { TodayMetrics } from "@/components/admin/status/today-metrics"
import { UsageCard } from "@/components/admin/status/usage-card"
import { ToolsCard } from "@/components/admin/status/tools-card"
import { LastErrorCard } from "@/components/admin/status/last-error-card"
import { runtimeOffline } from "@/components/admin/status/helpers"
import type { Usage } from "@/components/admin/status/types"

const USAGE_TOPICS: readonly LiveTopic[] = ["usage"]

export default function StatusPage() {
  // status/overview 来自全局 LiveProvider(单份订阅,本页不再重复打 /api/status、/api/overview);
  // usage 只在本页需要,走 WS 快照,首屏仍 HTTP
  const {
    status: s,
    overview: ov,
    statusLoading,
    overviewLoading,
    statusError,
    overviewError,
    refresh: refreshLive,
  } = useLive()
  const {
    data: usage,
    error: usageError,
    loading: usageLoading,
    refresh: refreshUsage,
  } = useLiveQuery<Usage>("/api/usage", USAGE_TOPICS, { acceptData: true })
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [restartOpen, setRestartOpen] = useState(false)

  async function refreshAll() {
    setRefreshing(true)
    try {
      await Promise.all([refreshLive(), refreshUsage({ force: true })])
    } finally {
      setRefreshing(false)
    }
  }

  async function restart() {
    setBusy(true)
    try {
      const r = await fetchApi("/api/runtime/restart", {
        method: "POST",
        timeoutMs: 45_000,
      })
      if (r.ok) {
        toast.success("Agent 已重启")
        setRestartOpen(false)
      } else {
        toast.error(`重启失败:${r.error}`)
      }
    } catch (e) {
      toast.error(`重启失败:${e instanceof Error ? e.message : String(e)}`)
    } finally {
      await Promise.all([refreshLive(), refreshUsage({ force: true })])
      setBusy(false)
    }
  }

  const m = ov?.metrics
  const channelDown =
    s != null &&
    ((runtimeOffline(s) && s.state !== "starting") ||
      s.channels.some((c) => !c.connected || !!c.lastError))
  const outboxPending = m?.outbox?.pending ?? 0
  const outboxSending = m?.outbox?.sending ?? 0
  const outboxFailed = m?.outbox?.failed ?? 0
  const reflectionPending = ov?.reflectionPendingCount ?? 0
  const hasAlerts =
    (ov?.humanSessions ?? 0) > 0 ||
    channelDown ||
    outboxPending > 0 ||
    outboxSending > 0 ||
    outboxFailed > 0 ||
    reflectionPending > 0
  const liveFetchError = statusError || overviewError

  return (
    <PageShell className="min-w-0">
      <PageHeader
        className="shrink-0"
        title="运行状态"
        description="查看运行状态与今日业务结果。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => void refreshAll()}
              disabled={refreshing || busy}
              aria-busy={refreshing}
            >
              {refreshing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <RefreshCw data-icon="inline-start" />
              )}
              刷新
            </Button>
            <Dialog
              open={restartOpen}
              onOpenChange={(next) => {
                if (!busy) setRestartOpen(next)
              }}
            >
              <DialogTrigger
                render={<Button disabled={busy} className="w-full sm:w-auto" />}
              >
                {busy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RotateCw data-icon="inline-start" />
                )}
                {busy ? "重启中…" : "重启 Agent"}
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>确认重启 Agent？</DialogTitle>
                  <DialogDescription>
                    重启会断开当前连接并重新加载服务，进行中的会话可能中断。
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose
                    render={<Button variant="outline" disabled={busy} />}
                  >
                    取消
                  </DialogClose>
                  <Button onClick={() => void restart()} disabled={busy}>
                    {busy ? <Spinner data-icon="inline-start" /> : null}
                    {busy ? "重启中…" : "确认重启"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        }
      />

      {liveFetchError ? (
        <Notice
          variant="warning"
          title="实时状态同步异常"
          description={liveFetchError}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refreshLive()}
          >
            重试
          </Button>
        </Notice>
      ) : null}

      {hasAlerts ? (
        <AlertsNotice
          ov={ov}
          s={s}
          outboxPending={outboxPending}
          outboxSending={outboxSending}
          outboxFailed={outboxFailed}
          reflectionPending={reflectionPending}
        />
      ) : null}

      <OverviewStats
        s={s}
        ov={ov}
        statusLoading={statusLoading}
        overviewLoading={overviewLoading}
      />

      <TodayMetrics s={s} ov={ov} />

      <div className="grid items-start gap-4 2xl:grid-cols-12">
        <div className="min-w-0 2xl:col-span-7">
          <UsageCard
            usage={usage}
            usageError={usageError}
            usageLoading={usageLoading}
            refreshUsage={refreshUsage}
          />
        </div>
        <div className="min-w-0 2xl:col-span-5">
          <ToolsCard
            usage={usage}
            usageError={usageError}
            usageLoading={usageLoading}
            refreshUsage={refreshUsage}
          />
        </div>
      </div>

      {s?.lastError && <LastErrorCard lastError={s.lastError} />}
    </PageShell>
  )
}
