"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react"
import { usePathname } from "next/navigation"
import {
  getLiveConnectionState,
  subscribeLiveConnection,
  type LiveConnectionState,
} from "@/components/admin/live-socket"
import { useLiveQuery } from "@/components/admin/use-live-query"
import type { LiveTopic } from "@/lib/core/live/topics"
import { DEFAULT_BRAND } from "@/lib/core/brand"
import type { ChannelId } from "@/lib/core/chat/types"
import type { OverviewSnapshot } from "@/lib/core/overview"

const ADMIN_PAGE_TITLES: Record<string, string> = {
  "/admin/logs": "运行日志",
  "/admin/sessions": "会话",
  "/admin/handoff": "人工队列",
  "/admin/proactive": "主动回复",
  "/admin/kb": "知识库",
  "/admin/reflection": "反思",
  "/admin/ranking": "问题排行",
  "/admin/config": "配置",
  "/admin/groups": "生效会话",
  "/admin/capabilities": "能力",
  "/admin/plugins": "插件",
  "/admin/audit": "管理审计",
}

function adminPageTitle(pathname: string): string {
  if (pathname === "/admin") return "运行状态"
  return (
    Object.entries(ADMIN_PAGE_TITLES).find(
      ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )?.[1] ?? "客服中台"
  )
}

/** 与 RuntimeStatus.channels / ChannelStatus 对齐 */
export interface ChannelStatusView {
  id: ChannelId
  connected: boolean
  lastError?: string
  detail?: string
}

export interface Status {
  state: string
  ready?: boolean
  sessionCount: number
  handoffQueue: number
  lastError?: string
  bootedAt?: number
  channels: ChannelStatusView[]
}

export type Overview = OverviewSnapshot

interface Live {
  status: Status | null
  overview: Overview | null
  statusLoading: boolean
  overviewLoading: boolean
  statusError: string | null
  overviewError: string | null
  liveState: LiveConnectionState
  lastUpdated: number | null
  /** 立即触发一次状态/总览刷新(推送之外的主动刷新,如重启后) */
  refresh: () => Promise<void>
}

const STATUS_TOPICS: readonly LiveTopic[] = ["status"]
const OVERVIEW_TOPICS: readonly LiveTopic[] = ["overview"]

const LiveCtx = createContext<Live>({
  status: null,
  overview: null,
  statusLoading: true,
  overviewLoading: true,
  statusError: null,
  overviewError: null,
  liveState: "idle",
  lastUpdated: null,
  refresh: async () => {},
})

export function useLive() {
  return useContext(LiveCtx)
}

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const liveState = useSyncExternalStore(
    subscribeLiveConnection,
    getLiveConnectionState,
    () => "idle" as LiveConnectionState
  )
  // status/overview 走 WS 快照;首屏仍 HTTP
  const statusQuery = useLiveQuery<Status>("/api/status", STATUS_TOPICS, {
    acceptData: true,
  })
  const overviewQuery = useLiveQuery<Overview>(
    "/api/overview",
    OVERVIEW_TOPICS,
    {
      acceptData: true,
    }
  )
  const status = statusQuery.data
  const overview = overviewQuery.data
  const statusLoading = statusQuery.loading
  const overviewLoading = overviewQuery.loading
  const statusError = statusQuery.error
  const overviewError = overviewQuery.error
  const lastUpdated =
    Math.max(statusQuery.updatedAt ?? 0, overviewQuery.updatedAt ?? 0) || null

  // 标题保留品牌、当前后台上下文与待处理人工会话数；不放会话或客户标识。
  useEffect(() => {
    const n = overview?.humanSessions ?? 0
    const brandName = overview?.brandName?.trim() || DEFAULT_BRAND.name
    const title = `${adminPageTitle(pathname)} · ${brandName}`
    document.title = n > 0 ? `(${n}) ${title}` : title
  }, [overview?.brandName, overview?.humanSessions, pathname])

  // 主动刷新(如重启后):排在在飞请求之后再补一发,确保拿到调用时刻之后的数据
  const refreshStatus = statusQuery.refresh
  const refreshOverview = overviewQuery.refresh
  const refresh = useCallback(async () => {
    await Promise.all([
      refreshStatus({ force: true }),
      refreshOverview({ force: true }),
    ])
  }, [refreshStatus, refreshOverview])

  const value = useMemo(
    () => ({
      status,
      overview,
      statusLoading,
      overviewLoading,
      statusError,
      overviewError,
      liveState,
      lastUpdated,
      refresh,
    }),
    [
      status,
      overview,
      statusLoading,
      overviewLoading,
      statusError,
      overviewError,
      liveState,
      lastUpdated,
      refresh,
    ]
  )
  return <LiveCtx.Provider value={value}>{children}</LiveCtx.Provider>
}
