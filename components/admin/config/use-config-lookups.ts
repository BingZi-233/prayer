"use client"

import { useEffect, useState } from "react"
import type { AppConfig as Cfg } from "@/lib/core/config/schema"
import { fetchApi } from "@/lib/core/http-client"
import { qqChatIds } from "./form-values"

interface AdminCandidate {
  userId: number
  name: string
  role: "owner" | "admin"
  groupIds: number[]
}

interface ChatNameEntry {
  channel?: string
  chatId?: string
  name?: string
  chatName?: string
}

/** 配置页的群列表、管理员名单、会话显示名。主配置加载仍在 useConfigForm。 */
export function useConfigLookups(cfg: Cfg | null) {
  const [groups, setGroups] = useState<
    { groupId: number; groupName: string }[] | null
  >(null)
  const [groupsLoading, setGroupsLoading] = useState(true)
  const [admins, setAdmins] = useState<AdminCandidate[] | null>(null)
  const [adminsLoading, setAdminsLoading] = useState(false)
  /** chatId 字符串 → 显示名（/api/chats/names，含 TG 负 id） */
  const [chatNames, setChatNames] = useState<Record<string, string>>({})

  useEffect(() => {
    const controller = new AbortController()
    fetchApi<{ groupId: number; groupName: string }[]>("/api/onebot/groups", {
      signal: controller.signal,
    })
      .then((r) => {
        if (controller.signal.aborted) return
        setGroups(r.ok ? r.data : null)
      })
      .catch(() => {
        if (!controller.signal.aborted) setGroups(null)
      })
      .finally(() => {
        if (!controller.signal.aborted) setGroupsLoading(false)
      })
    return () => controller.abort()
  }, [])

  // 多通道会话显示名
  useEffect(() => {
    const controller = new AbortController()
    fetchApi<ChatNameEntry[]>("/api/chats/names", {
      signal: controller.signal,
    })
      .then((r) => {
        if (controller.signal.aborted) return
        if (!r.ok || !Array.isArray(r.data)) return
        const map: Record<string, string> = {}
        for (const row of r.data) {
          if (!row.channel || row.chatId == null) continue
          map[`${row.channel}:${row.chatId}`] = String(
            row.chatName ?? row.name ?? row.chatId
          )
        }
        setChatNames(map)
      })
      .catch(() => {
        /* 名称仅展示用，失败静默 */
      })
    return () => controller.abort()
  }, [])

  // QQ 生效群变化后重拉跨群管理员名单(去重)。服务端 name-cache(含 role)命中时几乎瞬时。
  const enabledQq = cfg ? qqChatIds(cfg.enabledChats) : []
  const enabledKey = enabledQq
    .slice()
    .sort((a, b) => a - b)
    .join(",")
  // 渲染期调整 loading/清空,避免在 effect 同步路径里 setState
  const [prevEnabledKey, setPrevEnabledKey] = useState(enabledKey)
  if (prevEnabledKey !== enabledKey) {
    setPrevEnabledKey(enabledKey)
    if (enabledKey) {
      setAdminsLoading(true)
    } else {
      setAdmins([])
      setAdminsLoading(false)
    }
  }
  useEffect(() => {
    if (!enabledKey) return
    const controller = new AbortController()
    fetchApi<AdminCandidate[]>(
      `/api/onebot/admins?groups=${encodeURIComponent(enabledKey)}`,
      { signal: controller.signal }
    )
      .then((r) => {
        if (controller.signal.aborted) return
        setAdmins(r.ok ? r.data : null)
      })
      .catch(() => {
        if (!controller.signal.aborted) setAdmins(null)
      })
      .finally(() => {
        if (!controller.signal.aborted) setAdminsLoading(false)
      })
    return () => controller.abort()
    // 仅随 QQ 生效群集合变化刷新;cfg 本体其它字段不触发
  }, [enabledKey])

  return {
    groups,
    groupsLoading,
    admins,
    adminsLoading,
    chatNames,
  }
}
