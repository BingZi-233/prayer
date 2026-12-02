// name-cache 的 SQLite 持久化层:群列表快照 / 会话名 / 用户分表 / 成员列表快照。
// 与内存 NameCache 同步写入,进程重启后从 DB 灌回,TTL 未过则不再打 OneBot。
// 过期判定的 now 由调用方传入,便于单测注入时钟。
// 会话名以 name_cache_chat(channel, chat_id TEXT) 为准;旧 INTEGER 表双写双读。

import type Database from "better-sqlite3"
import { isChannelId, type ChannelId } from "./types"

/** 通道无关会话显示名。内存、持久化、多通道 API 的同一形态。 */
export type ChatNameRow = {
  channel: ChannelId
  chatId: string
  chatName: string
}

/** QQ OneBot 群列表视图。HTTP `/api/onebot/groups` 仍返回这个形状。 */
export type GroupNameRow = { groupId: number; groupName: string }

/** role 可选:旧缓存无此字段;新写入含 OneBot role(owner/admin/member),供额外监听 AT 等复用 */
export type UserNameRow = { userId: number; name: string; role?: string }

export type PersistedChatName = ChatNameRow & { exp: number }

type PersistedGroupsSnap = { rows: ChatNameRow[]; exp: number }
type PersistedMembersSnap = {
  groupId: number
  rows: UserNameRow[]
  exp: number
}

type NameCacheSnapshot = {
  groupsSnap: PersistedGroupsSnap | null
  chats: PersistedChatName[]
  users: Array<{ userId: number; name: string; exp: number }>
  membersSnaps: PersistedMembersSnap[]
}

export type NameCachePersistence = {
  /** now: 当前时钟(ms),用于过滤/清扫过期行 */
  load(now: number): NameCacheSnapshot
  saveGroupsList(rows: ChatNameRow[], exp: number, now: number): void
  /** 单会话名写入(不改动整包 groups list 快照) */
  saveChat(
    channel: ChannelId,
    chatId: string,
    name: string,
    exp: number,
    now: number
  ): void
  saveMembersList(
    groupId: number,
    rows: UserNameRow[],
    exp: number,
    now: number
  ): void
  clear(): void
}

function chatKey(channel: ChannelId, chatId: string): string {
  return `${channel}:${chatId}`
}

/** 旧 INTEGER 主键兼容读：负号 TG，否则 QQ。 */
function channelFromLegacyGroupId(groupId: number): ChannelId {
  return groupId < 0 ? "tg" : "qq"
}

function finiteNumber(v: unknown): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function parseGroupRows(raw: string): ChatNameRow[] | null {
  try {
    const v = JSON.parse(raw) as unknown
    if (!Array.isArray(v)) return null
    const out: ChatNameRow[] = []
    for (const x of v) {
      if (!x || typeof x !== "object") continue
      const o = x as {
        groupId?: unknown
        groupName?: unknown
        channel?: unknown
        chatId?: unknown
        name?: unknown
        chatName?: unknown
      }
      // 新形态 {channel, chatId, chatName|name}；群列表快照只收 QQ
      if (o.chatId != null || o.channel != null) {
        if (o.channel != null && o.channel !== "qq") continue
        const groupId = finiteNumber(o.chatId)
        if (groupId === null || groupId <= 0) continue
        const chatName = String(o.chatName ?? o.name ?? o.groupName ?? "")
        if (!chatName) continue
        out.push({ channel: "qq", chatId: String(groupId), chatName })
        continue
      }
      // 旧形态 {groupId, groupName}
      const groupId = finiteNumber(o.groupId)
      if (groupId === null || groupId <= 0) continue
      const chatName = String(o.groupName ?? o.name ?? "")
      if (!chatName) continue
      out.push({ channel: "qq", chatId: String(groupId), chatName })
    }
    return out
  } catch {
    return null
  }
}

/**
 * 同时写 ChatNameRow 与旧 {groupId, groupName}:
 * 回滚到只认 groupId 的版本时,群列表快照仍能读回(TTL 内不必重拉 OneBot)。
 */
function serializeGroupRows(rows: ChatNameRow[]): string {
  return JSON.stringify(
    rows.map((r) => {
      const n = finiteNumber(r.chatId)
      const dual =
        n !== null && n > 0 ? { groupId: n, groupName: r.chatName } : {}
      return {
        channel: r.channel,
        chatId: r.chatId,
        name: r.chatName,
        chatName: r.chatName,
        ...dual,
      }
    })
  )
}

function parseUserRows(raw: string): UserNameRow[] | null {
  try {
    const v = JSON.parse(raw) as unknown
    if (!Array.isArray(v)) return null
    return v
      .map((x) => {
        const o = x as { userId?: unknown; name?: unknown; role?: unknown }
        const row: UserNameRow = {
          userId: Number(o.userId),
          name: String(o.name ?? ""),
        }
        if (typeof o.role === "string" && o.role) row.role = o.role
        return row
      })
      .filter((r) => Number.isFinite(r.userId) && r.userId > 0)
  } catch {
    return null
  }
}

export function createSqliteNameCachePersistence(
  db: Database.Database
): NameCachePersistence {
  const loadGroupsList = db.prepare(
    "SELECT rows_json, exp FROM name_cache_groups_list WHERE id = 1"
  )
  const loadChats = db.prepare(
    "SELECT channel, chat_id, name, exp FROM name_cache_chat"
  )
  const loadGroups = db.prepare(
    "SELECT group_id, name, exp FROM name_cache_group"
  )
  const loadUsers = db.prepare("SELECT user_id, name, exp FROM name_cache_user")
  const loadMembers = db.prepare(
    "SELECT group_id, rows_json, exp FROM name_cache_members"
  )

  const upsertGroupsList = db.prepare(
    `INSERT INTO name_cache_groups_list (id, rows_json, exp) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET rows_json = excluded.rows_json, exp = excluded.exp`
  )
  const upsertChat = db.prepare(
    `INSERT INTO name_cache_chat (channel, chat_id, name, exp) VALUES (?, ?, ?, ?)
     ON CONFLICT(channel, chat_id) DO UPDATE SET name = excluded.name, exp = excluded.exp`
  )
  const upsertGroup = db.prepare(
    `INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)
     ON CONFLICT(group_id) DO UPDATE SET name = excluded.name, exp = excluded.exp`
  )
  const upsertUser = db.prepare(
    `INSERT INTO name_cache_user (user_id, name, exp) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, exp = excluded.exp`
  )
  const upsertMembers = db.prepare(
    `INSERT INTO name_cache_members (group_id, rows_json, exp) VALUES (?, ?, ?)
     ON CONFLICT(group_id) DO UPDATE SET rows_json = excluded.rows_json, exp = excluded.exp`
  )

  const clearGroupsList = db.prepare("DELETE FROM name_cache_groups_list")
  const clearChats = db.prepare("DELETE FROM name_cache_chat")
  const clearGroups = db.prepare("DELETE FROM name_cache_group")
  const clearUsers = db.prepare("DELETE FROM name_cache_user")
  const clearMembers = db.prepare("DELETE FROM name_cache_members")
  const purgeChats = db.prepare("DELETE FROM name_cache_chat WHERE exp <= ?")
  const purgeGroups = db.prepare("DELETE FROM name_cache_group WHERE exp <= ?")
  const purgeUsers = db.prepare("DELETE FROM name_cache_user WHERE exp <= ?")
  const purgeMembers = db.prepare(
    "DELETE FROM name_cache_members WHERE exp <= ?"
  )
  const purgeGroupsList = db.prepare(
    "DELETE FROM name_cache_groups_list WHERE exp <= ?"
  )

  function purgeExpired(now: number): void {
    purgeGroupsList.run(now)
    purgeChats.run(now)
    purgeGroups.run(now)
    purgeUsers.run(now)
    purgeMembers.run(now)
  }

  function writeChat(
    channel: ChannelId,
    chatId: string,
    name: string,
    exp: number
  ): void {
    upsertChat.run(channel, chatId, name, exp)
    const n = finiteNumber(chatId)
    if (n !== null) upsertGroup.run(n, name, exp)
  }

  const saveGroupsTx = db.transaction(
    (rows: ChatNameRow[], exp: number, now: number) => {
      purgeExpired(now)
      upsertGroupsList.run(serializeGroupRows(rows), exp)
      for (const r of rows) writeChat(r.channel, r.chatId, r.chatName, exp)
    }
  )

  const saveMembersTx = db.transaction(
    (groupId: number, rows: UserNameRow[], exp: number, now: number) => {
      purgeExpired(now)
      upsertMembers.run(groupId, JSON.stringify(rows), exp)
      for (const r of rows) upsertUser.run(r.userId, r.name, exp)
    }
  )

  const clearTx = db.transaction(() => {
    clearGroupsList.run()
    clearChats.run()
    clearGroups.run()
    clearUsers.run()
    clearMembers.run()
  })

  return {
    load(now: number): NameCacheSnapshot {
      purgeExpired(now)

      const gl = loadGroupsList.get() as
        { rows_json: string; exp: number } | undefined
      let groupsSnap: PersistedGroupsSnap | null = null
      if (gl && gl.exp > now) {
        const rows = parseGroupRows(gl.rows_json)
        // 解析失败 → 丢弃快照(强制下次走 OneBot);合法空数组 [] 仍算命中
        if (rows) groupsSnap = { rows, exp: gl.exp }
      }

      const chats: PersistedChatName[] = []
      const seen = new Set<string>()
      for (const r of loadChats.all() as {
        channel: string
        chat_id: string
        name: string
        exp: number
      }[]) {
        if (r.exp <= now) continue
        if (!isChannelId(r.channel)) continue
        const chatId = String(r.chat_id)
        if (!chatId) continue
        seen.add(chatKey(r.channel, chatId))
        chats.push({
          channel: r.channel,
          chatId,
          chatName: r.name,
          exp: r.exp,
        })
      }
      for (const r of loadGroups.all() as {
        group_id: number
        name: string
        exp: number
      }[]) {
        if (r.exp <= now) continue
        const channel = channelFromLegacyGroupId(r.group_id)
        const chatId = String(r.group_id)
        const key = chatKey(channel, chatId)
        if (seen.has(key)) continue
        seen.add(key)
        chats.push({ channel, chatId, chatName: r.name, exp: r.exp })
      }

      const users = (
        loadUsers.all() as { user_id: number; name: string; exp: number }[]
      )
        .filter((r) => r.exp > now)
        .map((r) => ({ userId: r.user_id, name: r.name, exp: r.exp }))

      const membersSnaps: PersistedMembersSnap[] = []
      for (const r of loadMembers.all() as {
        group_id: number
        rows_json: string
        exp: number
      }[]) {
        if (r.exp <= now) continue
        const rows = parseUserRows(r.rows_json)
        if (!rows) continue // 损坏 JSON → 跳过,下次 miss 重拉
        membersSnaps.push({ groupId: r.group_id, rows, exp: r.exp })
      }

      return { groupsSnap, chats, users, membersSnaps }
    },

    saveGroupsList(rows, exp, now) {
      saveGroupsTx(rows, exp, now)
    },

    saveChat(channel, chatId, name, exp, now) {
      const id = String(chatId).trim()
      if (!id || !name) return
      purgeExpired(now)
      writeChat(channel, id, name, exp)
    },

    saveMembersList(groupId, rows, exp, now) {
      saveMembersTx(groupId, rows, exp, now)
    },

    clear() {
      clearTx()
    },
  }
}
