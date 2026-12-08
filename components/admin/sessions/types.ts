import type { ChannelId } from "@/lib/core/chat/types"
import type { SessionDto } from "@/lib/core/contracts/admin"

export type Sess = SessionDto

export interface Msg {
  role: string
  text?: string
  tool?: string
  input?: string
  result?: string
  ts?: number
  model?: string
}

export type Filter = "all" | "active" | "human"
export type ChannelFilter = "all" | ChannelId
