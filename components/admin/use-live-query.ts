"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { fetchApi } from "@/lib/core/http-client"
import {
  advanceGeneration,
  isStaleHttpResponse,
} from "@/lib/core/live/http-generation"
import type { LiveTopic } from "@/lib/core/live/topics"
import { subscribeLive } from "./live-socket"

export type UseLiveQueryOptions<T> = {
  /**
   * 接受 type:data 快照并直接 set。status/overview/usage 使用。
   * 重连一律 HTTP 重取;与快照的先后靠代际丢弃过期响应。
   */
  acceptData?: boolean
  /**
   * 接受 type:append 增量。HTTP 整份到达时以该响应为基线再合并
   * 请求开始之后到达的增量,避免竞态重复或丢条。
   */
  mergeAppend?: (baseline: T | null, incoming: unknown[]) => T
}

// 实时数据 hook:挂载拉一次,之后只在服务端推送相关主题(或实时连接重建)时更新。
// 返回 { data, error, loading, updatedAt, refresh }。首次响应前 loading=true,之后静默更新。
//
// 保护:
// 1. in-flight 闸门 —— 上一发未回绝不再发(Node 单线程 + 同步 sqlite,堆请求曾打出 502);
//    在飞期间来的失效只记 dirty,落地后补拉一次,不丢变更也不叠请求。
//    写操作后要读到新数据,用 refresh({ force: true }):排在在飞请求之后再补一发。
// 2. 隐藏页不拉 HTTP —— document.hidden 时只记 stale,回到前台再拉一次。
//    快照(status/overview/usage)与 logs 增量隐藏时直接合并,不走 stale。
// 3. url 变更时旧响应按过期丢弃,不覆盖新数据。
// 4. status 代际:HTTP 在飞期间若收到 WS 快照,丢弃之后落地的那份 HTTP。
export function useLiveQuery<T>(
  url: string,
  topics: readonly LiveTopic[],
  options: UseLiveQueryOptions<T> = {}
) {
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
  const optionsRef = useRef(options)
  const generation = useRef(0)
  // 本次 HTTP 开始之后到达的增量,落地时并回基线
  const extrasRef = useRef<unknown[]>([])
  useEffect(() => {
    optionsRef.current = options
  })

  const run = useCallback(async () => {
    extrasRef.current = []
    const started = generation.current
    const p = (async () => {
      try {
        const r = await fetchApi<T>(url)
        if (!active.current || url !== urlRef.current) return
        if (isStaleHttpResponse(started, generation.current)) return
        if (r.ok) {
          const mergeAppend = optionsRef.current.mergeAppend
          if (mergeAppend) {
            const extras = extrasRef.current
            extrasRef.current = []
            setData(mergeAppend(r.data as T, extras))
          } else {
            setData(r.data as T)
          }
          setError(null)
          setUpdatedAt(Date.now())
        } else {
          setError(r.error ?? "加载失败")
        }
      } catch (e) {
        if (!active.current || url !== urlRef.current) return
        if (isStaleHttpResponse(started, generation.current)) return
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
    stale.current = false
    // 有在途请求时不能先清 dirty 再 refresh:refresh 会直接返回旧 inFlight,
    // 旧请求落地后因 url 已变被丢弃,新 url 再也没人发。记 dirty 让 finally 补发。
    if (inFlight.current) {
      dirty.current = true
    } else {
      dirty.current = false
    }
    void refresh()
    return () => {
      active.current = false
    }
  }, [refresh, url])

  const topicKey = topics.join(",")
  useEffect(() => {
    const list = topicKey.split(",") as LiveTopic[]
    return subscribeLive(list, (event) => {
      if (!active.current) return
      const opts = optionsRef.current
      if (event.type === "data" && opts.acceptData) {
        generation.current = advanceGeneration(generation.current)
        dirty.current = false
        stale.current = false
        setData(event.data as T)
        setError(null)
        setUpdatedAt(Date.now())
        setLoading(false)
        return
      }
      if (event.type === "append" && opts.mergeAppend) {
        if (event.entries.length === 0) return
        const mergeAppend = opts.mergeAppend
        extrasRef.current = extrasRef.current.concat(event.entries)
        setData((prev) => mergeAppend(prev, event.entries))
        setError(null)
        setUpdatedAt(Date.now())
        setLoading(false)
        return
      }
      invalidateRef.current()
    })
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
