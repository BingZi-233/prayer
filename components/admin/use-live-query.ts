"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { fetchApi } from "@/lib/core/http-client"
import type { LiveTopic } from "@/lib/core/live/topics"
import { subscribeLive } from "./live-socket"

// 实时数据 hook:挂载拉一次,之后只在服务端推送相关主题失效(或实时连接重建)时重拉。
// 返回 { data, error, loading, updatedAt, refresh }。首次响应前 loading=true,之后静默更新。
//
// 保护:
// 1. in-flight 闸门 —— 上一发未回绝不再发(Node 单线程 + 同步 sqlite,堆请求曾打出 502);
//    在飞期间来的失效只记 dirty,落地后补拉一次,不丢变更也不叠请求。
//    写操作后要读到新数据,用 refresh({ force: true }):排在在飞请求之后再补一发。
// 2. 隐藏页不拉 —— document.hidden 时只记 stale,回到前台再拉一次。
// 3. url 变更时旧响应按过期丢弃,不覆盖新数据。
export function useLiveQuery<T>(url: string, topics: readonly LiveTopic[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // 最近一次成功取数的时刻(顶栏「刷新于 Ns 前」)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)

  const inFlight = useRef<Promise<void> | null>(null)
  // 在飞期间收到失效:落地后补拉
  const dirty = useRef(false)
  // 隐藏期间收到失效:回前台后补拉
  const stale = useRef(false)
  const active = useRef(true)
  const urlRef = useRef(url)
  const invalidateRef = useRef<() => void>(() => {})

  const run = useCallback(async () => {
    const p = (async () => {
      try {
        const r = await fetchApi<T>(url)
        if (!active.current || url !== urlRef.current) return
        if (r.ok) {
          setData(r.data as T)
          setError(null)
          setUpdatedAt(Date.now())
        } else {
          setError(r.error ?? "加载失败")
        }
      } catch (e) {
        if (!active.current || url !== urlRef.current) return
        setError(e instanceof Error ? e.message : "网络错误")
      } finally {
        inFlight.current = null
        if (active.current) {
          setLoading(false)
          if (dirty.current) {
            dirty.current = false
            invalidateRef.current()
          }
        }
      }
    })()
    inFlight.current = p
    return p
  }, [url])

  const invalidate = useCallback(() => {
    if (!active.current) return
    if (document.hidden) {
      stale.current = true
      return
    }
    if (inFlight.current) {
      dirty.current = true
      return
    }
    void run()
  }, [run])
  useEffect(() => {
    invalidateRef.current = invalidate
  }, [invalidate])

  const refresh = useCallback(
    async (opts?: { force?: boolean }) => {
      if (inFlight.current) {
        if (!opts?.force) return inFlight.current
        // 在飞的那发可能早于本次写操作,等它落地后再补一发拿新数据
        await inFlight.current.catch(() => {})
      }
      return run()
    },
    [run]
  )

  useEffect(() => {
    active.current = true
    urlRef.current = url
    dirty.current = false
    stale.current = false
    void refresh()
    return () => {
      active.current = false
    }
  }, [refresh, url])

  const topicKey = topics.join(",")
  useEffect(() => {
    const list = topicKey.split(",") as LiveTopic[]
    return subscribeLive(list, () => invalidateRef.current())
  }, [topicKey])

  useEffect(() => {
    const onVisible = () => {
      if (document.hidden || !stale.current) return
      stale.current = false
      invalidateRef.current()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [])

  return { data, error, loading, updatedAt, refresh }
}
