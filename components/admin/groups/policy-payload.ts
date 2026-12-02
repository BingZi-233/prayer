import { legacyPolicyKeyToClear } from "@/lib/core/chat/enabled-chats"
import type { ChannelId } from "@/lib/core/chat/types"
import type { Tri, GroupPolicy, Row } from "./types"

export function triFrom(v: boolean | undefined): Tri {
  if (v === undefined) return "inherit"
  return v ? "on" : "off"
}

export function triToBool(t: Tri): boolean | undefined {
  if (t === "inherit") return undefined
  return t === "on"
}

export function rowLabel(
  r: Pick<Row, "channel" | "chatId">,
  nameFn: (channel: ChannelId, chatId: string) => string
): string {
  const n = nameFn(r.channel, r.chatId)
  if (n && n !== r.chatId) return n
  return r.chatId
}

/**
 * 策略写 payload：新键 policyKey；QQ 同时清掉历史裸群号键，避免 getGroupPolicy 回退读到旧覆盖。
 */
export function policyWritePayload(
  row: Pick<Row, "channel" | "chatId" | "policyKey">,
  policy: GroupPolicy | null
): Record<string, GroupPolicy | null> {
  const out: Record<string, GroupPolicy | null> = { [row.policyKey]: policy }
  const legacy = legacyPolicyKeyToClear(row.channel, row.chatId)
  if (legacy !== null) out[legacy] = null
  return out
}
