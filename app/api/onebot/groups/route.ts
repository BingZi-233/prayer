import { NextResponse } from "next/server"
import { getRuntime } from "@/lib/runtime"
import { ok, fail, safeApiError } from "@/lib/core/api"
import {
  getNameCache,
  qqGroupNameRows,
  type ChatNameRow,
} from "@/lib/core/chat/name-cache"

function parseGroups(raw: { id: string; name: string }[]): ChatNameRow[] {
  const out: ChatNameRow[] = []
  for (const g of raw) {
    const groupId = Number(g.id)
    if (!Number.isFinite(groupId) || groupId <= 0) continue
    out.push({
      channel: "qq",
      chatId: String(groupId),
      chatName: String(g.name ?? groupId),
    })
  }
  return out
}

// 并发冷 miss 共用一次 OneBot 拉取
let groupsInflight: Promise<ChatNameRow[] | null> | null = null

async function fetchGroupsFresh(): Promise<ChatNameRow[] | null> {
  if (groupsInflight) return groupsInflight
  groupsInflight = (async () => {
    const raw = await getRuntime().getGroups("qq")
    if (!Array.isArray(raw)) return null
    const list = parseGroups(raw)
    getNameCache().setGroupsList(list)
    return list
  })().finally(() => {
    groupsInflight = null
  })
  return groupsInflight
}

export async function GET(): Promise<NextResponse> {
  try {
    const cache = getNameCache()
    const hit = cache.getGroupsList()
    if (hit) {
      return NextResponse.json(ok(qqGroupNameRows(hit)))
    }

    const list = await fetchGroupsFresh()
    if (!list) {
      return NextResponse.json(fail("bot 未连接或无法获取群列表"), {
        status: 503,
      })
    }
    return NextResponse.json(ok(qqGroupNameRows(list)))
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}
