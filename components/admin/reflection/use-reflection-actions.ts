"use client"

import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { useLiveQuery } from "@/components/admin/use-live-query"
import type { LiveTopic } from "@/lib/core/live/topics"
import { fetchApi } from "@/lib/core/http-client"
import type { Data, EntryStatus } from "./types"
import { runReflectionAction } from "./request-action"

const REFLECTION_TOPICS: readonly LiveTopic[] = ["reflection"]

/**
 * reflection 页的数据、派生计数与两个动作。
 *
 * 两者互不依赖:autoPromote 用 promoteBusy,act 用 acting(各管各的
 * 「正在操作哪一行」的锁,彼此不读对方的状态)。共享的只有 /api/reflection 这一份
 * 实时数据与 refresh —— 所以整体收进一个 hook,不必按动作再拆。
 */
export function useReflectionActions() {
  // 状态筛选在服务端 SQL 层过滤;切换即换查询 url
  const [statusFilter, setStatusFilter] = useState<EntryStatus | null>(null)
  const [page, setPage] = useState(1)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [batchActing, setBatchActing] = useState<"approve" | "reject" | null>(
    null
  )
  const pageSize = 25
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  })
  if (statusFilter) query.set("status", statusFilter)
  const {
    data: d,
    error,
    loading,
    refresh,
  } = useLiveQuery<Data>(
    `/api/reflection?${query.toString()}`,
    REFLECTION_TOPICS
  )
  const [promoteBusy, setPromoteBusy] = useState(false)
  const [acting, setActing] = useState<number | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  useEffect(() => {
    // StrictMode 会先清理再重新装配;每次装配都创建新的控制器。
    const controller = new AbortController()
    lifecycle.current = controller
    return () => controller.abort()
  }, [])
  // 已入库数取服务端按状态计数,不依赖(可能被筛选/截断的)当前列表。
  // 手动「立即升格评审」只要求候选数达标，不受定时自动升格开关(promoteMs === 0)限制。
  const approvedCount = d?.counts.approved ?? 0
  const pendingCount = d?.counts.pending ?? 0
  const willPromote = d ? approvedCount >= d.config.promoteMinEntries : false
  if (d && d.pagination.totalPages > 0 && page > d.pagination.totalPages) {
    setPage(d.pagination.totalPages)
  }
  const selectableIds = (d?.entries ?? [])
    .filter((e) => (e.status ?? "approved") === "pending")
    .map((e) => e.id)
  const selectableSet = new Set(selectableIds)
  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id))
  const selectedCount = selectableIds.filter((id) => selectedIds.has(id)).length

  function changeStatusFilter(value: EntryStatus | null) {
    setStatusFilter(value)
    setPage(1)
    setSelectedIds(new Set())
  }

  function changePage(next: number) {
    setPage(Math.max(1, next))
    setSelectedIds(new Set())
  }

  function selectPage(checked: boolean) {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      for (const id of selectableIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function selectEntry(id: number, checked: boolean) {
    if (!selectableSet.has(id)) return
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function autoPromote() {
    const controller = lifecycle.current
    if (!controller || controller.signal.aborted) return
    setPromoteBusy(true)
    try {
      const r = await runReflectionAction<{
        considered: number
        promoted: number
      }>(
        "/api/reflection/promote",
        { method: "POST" },
        () => {
          if (!controller.signal.aborted)
            toast.info("升格任务已提交，正在等待结果。")
        },
        controller.signal
      )
      if (controller.signal.aborted) return
      if (r.ok) {
        toast.success(
          r.data.promoted > 0
            ? `自动升格:评审 ${r.data.considered} 条,升格 ${r.data.promoted} 条`
            : `升格评审完成:候选 ${r.data.considered} 条,无需升格`
        )
      } else {
        toast.error(
          `${r.outcomeUnknown ? "升格结果待确认" : "升格失败"}:${r.error}`
        )
      }
    } catch (e) {
      if (!controller.signal.aborted)
        toast.error(`升格失败:${e instanceof Error ? e.message : String(e)}`)
    } finally {
      if (!controller.signal.aborted) {
        await refresh({ force: true })
        if (!controller.signal.aborted) setPromoteBusy(false)
      }
    }
  }

  async function act(id: number, action: "approve" | "reject" | "promote") {
    const controller = lifecycle.current
    if (
      !controller ||
      controller.signal.aborted ||
      batchActing != null ||
      acting != null
    )
      return
    setActing(id)
    try {
      const init = {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, action }),
      }
      const r =
        action === "promote"
          ? await runReflectionAction<{ file: string }>(
              "/api/reflection",
              init,
              () => {
                if (!controller.signal.aborted)
                  toast.info("升格任务已提交，正在等待结果。")
              },
              controller.signal
            )
          : await fetchApi<{ file?: string }>("/api/reflection", {
              ...init,
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(30_000),
              ]),
            })
      if (controller.signal.aborted) return
      if (r.ok) {
        if (action === "promote")
          toast.success(`已升格为正式文档：${r.data.file}`)
        else toast.success(action === "approve" ? "已审核入库" : "已驳回")
        await refresh({ force: true })
      } else toast.error(r.error || "操作失败")
    } catch (e) {
      if (!controller.signal.aborted)
        toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      if (!controller.signal.aborted) {
        setSelectedIds((previous) => {
          if (!previous.has(id)) return previous
          const next = new Set(previous)
          next.delete(id)
          return next
        })
        setActing(null)
      }
    }
  }

  async function batchAct(action: "approve" | "reject") {
    const controller = lifecycle.current
    const ids = selectableIds.filter((id) => selectedIds.has(id))
    if (
      !controller ||
      controller.signal.aborted ||
      ids.length === 0 ||
      batchActing != null ||
      acting != null
    )
      return
    setBatchActing(action)
    try {
      const r = await fetchApi<{ updated: number }>("/api/reflection", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids, action }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(30_000),
        ]),
      })
      if (controller.signal.aborted) return
      if (r.ok)
        toast.success(
          action === "approve"
            ? `已批量审核入库 ${r.data.updated} 条`
            : `已批量驳回 ${r.data.updated} 条`
        )
      else toast.error(r.error || "批量操作失败")
    } catch (e) {
      if (!controller.signal.aborted)
        toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      if (!controller.signal.aborted) {
        // 成功、冲突或结果未知都刷新一次,让计数和当前页回到服务端事实。
        try {
          await refresh({ force: true })
        } finally {
          if (!controller.signal.aborted) {
            setSelectedIds(new Set())
            setBatchActing(null)
          }
        }
      }
    }
  }

  return {
    data: d,
    error,
    loading,
    refresh,
    promoteBusy,
    acting,
    batchActing,
    approvedCount,
    pendingCount,
    statusFilter,
    setStatusFilter: changeStatusFilter,
    page,
    setPage: changePage,
    pageSize,
    selectedIds,
    selectedCount,
    selectableIds,
    allSelected,
    selectPage,
    selectEntry,
    batchAct,
    willPromote,
    autoPromote,
    act,
  }
}
