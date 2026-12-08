"use client"

import { useEffect, useState } from "react"
import {
  legacySessionKeyToCanonical,
  parseSessionKey,
} from "@/lib/core/chat/ids"
import type { ChannelId } from "@/lib/core/chat/types"
import { fetchApi } from "@/lib/core/http-client"

/** 与服务端 name-cache 一致:24h */
const CLIENT_NAME_TTL_MS = 24 * 60 * 60 * 1000

// ── 浏览器端模块级缓存:跨页切换不重复打 API ──
// 群列表 / 成员列表分存;成员按群整包(名片随群),不与群 id 混 key。

type ChatNameMap = Record<string, string> // `${channel}:${chatId}` → name
type ExpMap = { data: ChatNameMap; exp: number }
type MemberSnap = { data: Record<string, string>; exp: number }

let groupsCache: ExpMap | null = null
let groupsInflight: Promise<ChatNameMap> | null = null

const membersByChat = new Map<string, MemberSnap>()
const membersInflight = new Map<string, Promise<Record<string, string>>>()

function alive(exp: number): boolean {
  return Date.now() < exp
}

function chatNameKey(channel: ChannelId, chatId: string): string {
  return `${channel}:${chatId}`
}

function ingestNameRows(raw: unknown): ChatNameMap {
  if (!Array.isArray(raw)) return {}
  const data: ChatNameMap = {}
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const o = item as {
      channel?: unknown
      chatId?: unknown
      name?: unknown
      chatName?: unknown
      groupId?: unknown
      groupName?: unknown
    }
    if (typeof o.channel === "string" && o.chatId != null) {
      const channel = o.channel as ChannelId
      const chatId = String(o.chatId)
      data[chatNameKey(channel, chatId)] = String(
        o.chatName ?? o.name ?? chatId
      )
      continue
    }
    // 旧 {groupId, groupName} 快照：正 QQ、负 TG
    if (typeof o.groupId === "number" && Number.isFinite(o.groupId)) {
      const channel: ChannelId = o.groupId < 0 ? "tg" : "qq"
      const chatId = String(o.groupId)
      data[chatNameKey(channel, chatId)] = String(o.groupName ?? chatId)
    }
  }
  return data
}

async function loadGroups(): Promise<ChatNameMap> {
  if (groupsCache && alive(groupsCache.exp)) return groupsCache.data
  if (groupsInflight) return groupsInflight

  groupsInflight = fetchApi<unknown>("/api/chats/names")
    .then((r) => {
      if (!r.ok) return groupsCache?.data ?? {}
      const data = ingestNameRows(r.data)
      groupsCache = { data, exp: Date.now() + CLIENT_NAME_TTL_MS }
      return data
    })
    .catch(() => groupsCache?.data ?? {})
    .finally(() => {
      groupsInflight = null
    })

  return groupsInflight
}

async function loadMembers(
  channel: ChannelId,
  chatId: string
): Promise<Record<string, string>> {
  const key = chatNameKey(channel, chatId)
  const hit = membersByChat.get(key)
  if (hit && alive(hit.exp)) return hit.data

  if (channel !== "qq") {
    const empty: Record<string, string> = {}
    membersByChat.set(key, {
      data: empty,
      exp: Date.now() + CLIENT_NAME_TTL_MS,
    })
    return empty
  }

  const groupId = Number(chatId)
  if (!Number.isFinite(groupId) || groupId <= 0) {
    const empty: Record<string, string> = {}
    membersByChat.set(key, {
      data: empty,
      exp: Date.now() + CLIENT_NAME_TTL_MS,
    })
    return empty
  }

  const pending = membersInflight.get(key)
  if (pending) return pending

  const p = fetchApi<{ userId: number; name: string }[]>(
    `/api/onebot/members?group=${groupId}`
  )
    .then((r) => {
      if (!r.ok) return hit?.data ?? {}
      const data = Object.fromEntries(
        r.data.map((m) => [`${groupId}:${m.userId}`, m.name])
      ) as Record<string, string>
      membersByChat.set(key, {
        data,
        exp: Date.now() + CLIENT_NAME_TTL_MS,
      })
      return data
    })
    .catch(() => hit?.data ?? {})
    .finally(() => {
      membersInflight.delete(key)
    })

  membersInflight.set(key, p)
  return p
}

/** 解析会话键 → channel / chatId / 数字 groupId（成员 API 用）与 userId */
export function sessionKeyParts(key: string): {
  groupId: number
  chatId: string
  userId: string
  channel: ChannelId
} | null {
  const parsed = parseSessionKey(legacySessionKeyToCanonical(key))
  if (parsed) {
    const groupId = Number(parsed.chatId)
    return {
      groupId: Number.isFinite(groupId) ? groupId : 0,
      chatId: parsed.chatId,
      userId: parsed.userId,
      channel: parsed.channel,
    }
  }
  // 极旧裸键兜底
  const m = /^(-?\d+):(\d+)$/.exec(key)
  if (!m) return null
  return {
    groupId: Number(m[1]),
    chatId: m[1],
    userId: m[2],
    channel: "qq",
  }
}

function lookupName(map: ChatNameMap, channel: ChannelId, chatId: string) {
  return map[chatNameKey(channel, chatId)] ?? chatId
}

function lookupNameByGroupId(map: ChatNameMap, gid: number) {
  const id = String(gid)
  return map[chatNameKey("qq", id)] ?? map[chatNameKey("tg", id)] ?? id
}

// 拉 /api/chats/names 建 channel:chatId → name 映射;失败回退裸 id。
// 24h 内复用模块缓存,多组件挂载不重复请求。
export function useGroupNames() {
  const [names, setNames] = useState<ChatNameMap>(() =>
    groupsCache && alive(groupsCache.exp) ? groupsCache.data : {}
  )

  useEffect(() => {
    let aliveFlag = true
    void loadGroups().then((data) => {
      if (aliveFlag) setNames(data)
    })
    return () => {
      aliveFlag = false
    }
  }, [])

  const chatName = (channel: ChannelId, chatId: string) =>
    lookupName(names, channel, chatId)
  const name = (gid: number) => lookupNameByGroupId(names, gid)
  const label = (key: string) => {
    const p = sessionKeyParts(key)
    if (!p) return key
    const n = chatName(p.channel, p.chatId)
    return p.userId ? `${n} · ${p.userId}` : n
  }
  return { names, name, chatName, label }
}

function resolveMembers(joined: string): {
  seeded: Record<string, string>
  missing: { channel: ChannelId; chatId: string }[]
  applyToKeys: (memberMap: Record<string, string>) => Record<string, string>
} {
  const uniq = Array.from(new Set(joined.split(",").filter(Boolean)))
  const parts = uniq
    .map((k) => {
      const p = sessionKeyParts(k)
      return p ? { key: k, ...p } : null
    })
    .filter(
      (
        x
      ): x is {
        key: string
        groupId: number
        chatId: string
        userId: string
        channel: ChannelId
      } => !!x
    )

  const seen = new Set<string>()
  const missing: { channel: ChannelId; chatId: string }[] = []
  const seeded: Record<string, string> = {}
  for (const p of parts) {
    const key = chatNameKey(p.channel, p.chatId)
    if (seen.has(key)) continue
    seen.add(key)
    const hit = membersByChat.get(key)
    if (hit && alive(hit.exp)) Object.assign(seeded, hit.data)
    else missing.push({ channel: p.channel, chatId: p.chatId })
  }
  const applyToKeys = (memberMap: Record<string, string>) => {
    const out: Record<string, string> = {}
    for (const p of parts) {
      const nick = memberMap[`${p.groupId}:${p.userId}`]
      if (nick) out[p.key] = nick
    }
    return out
  }
  return { seeded, missing, applyToKeys }
}

// 解析 session key 对应的群成员群名片/昵称。
// 仅 QQ 拉 /api/onebot/members;其它通道空串。
// bot 断连/查不到 → memberName(key) 返回 ""(调用方回退 uid)。
export function useMemberNames(keys: string[]) {
  const [map, setMap] = useState<Record<string, string>>({})
  const joined = keys.join(",")

  const [seededFor, setSeededFor] = useState<string | null>(null)
  if (seededFor !== joined) {
    setSeededFor(joined)
    const { seeded, applyToKeys } = resolveMembers(joined)
    if (Object.keys(seeded).length > 0) {
      setMap((prev) => ({ ...prev, ...applyToKeys(seeded) }))
    }
  }

  useEffect(() => {
    const { missing, applyToKeys } = resolveMembers(joined)
    if (missing.length === 0) return

    let aliveFlag = true

    void Promise.all(missing.map((m) => loadMembers(m.channel, m.chatId))).then(
      (memberParts) => {
        if (!aliveFlag) return
        const merged = Object.assign({}, ...memberParts) as Record<
          string,
          string
        >
        setMap((prev) => ({ ...prev, ...applyToKeys(merged) }))
      }
    )

    return () => {
      aliveFlag = false
    }
  }, [joined])

  return (key: string) => map[key] || ""
}

/** 统一会话显示名称：优先拼接群名与成员名片，供会话页与人工队列页复用。 */
export function formatSessionDisplayName(
  key: string,
  chatName: (channel: ChannelId, chatId: string) => string,
  fallbackLabel: (key: string) => string,
  memberNick: (key: string) => string
): string {
  const parts = sessionKeyParts(key)
  if (!parts) return fallbackLabel(key)
  const nick = memberNick(key)
  const gName = chatName(parts.channel, parts.chatId)
  if (nick) return `${gName} · ${nick} (${parts.userId})`
  return parts.userId ? `${gName} · ${parts.userId}` : gName
}
