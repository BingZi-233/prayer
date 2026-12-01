import { CURRENT_MESSAGE_HEADER, THREAD_HEADER } from "../model/prompt"
import { sanitizeForModel } from "../model/sanitize-input"

export const PRIOR_USER_CONTEXT_LIMIT = 10
export const PRIOR_CONTEXT_MAX_CHARS = 2000
export const PRIOR_LINE_MAX_CHARS = 400
export const EMPTY_AT_PLACEHOLDER =
  "（用户仅 @ 了 bot，无新正文；请结合近期发言作答）"

function normalizeLine(text: string, lineMax: number): string {
  // prior 会并入 agent prompt,先剔敏感词
  let t = sanitizeForModel(text).trim()
  if (t.length > lineMax) t = t.slice(0, lineMax - 1) + "…"
  return t
    .replace(/\n+/g, "\n")
    .split("\n")
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join("\n")
}

/** texts 已是旧→新；从新到旧纳入直到 maxChars */
export function clipPriorTexts(
  texts: string[],
  maxChars: number,
  lineMax: number
): string[] {
  const kept: string[] = []
  let used = 0
  for (let i = texts.length - 1; i >= 0; i--) {
    const line = normalizeLine(texts[i], lineMax)
    const cost = line.length + 3 // "- " + newline estimate
    if (kept.length > 0 && used + cost > maxChars) break
    if (kept.length === 0 && cost > maxChars) {
      kept.push(line.slice(0, Math.max(1, maxChars - 1)) + "…")
      break
    }
    kept.push(line)
    used += cost
  }
  return kept.reverse()
}

export function formatPriorContext(
  prior: string[],
  currentBody: string
): string {
  if (!prior.length) return currentBody
  const lines = prior.map((p) => `- ${p}`).join("\n")
  const cur = currentBody.trim() ? currentBody.trim() : EMPTY_AT_PLACEHOLDER
  return `【用户近期发言（@前，旧→新）】\n${lines}\n【当前消息】\n${cur}`
}

/** 跟丢追问的窗口：再早的群聊对「还是这样」已经帮不上忙，也避免灌进整段 2 小时缓冲。 */
export const THREAD_WINDOW_MS = 45 * 60_000
export const THREAD_USER_LINES = 4
export const THREAD_OTHER_LINES = 6
export const THREAD_CONTEXT_MAX_CHARS = 1800
export const THREAD_LINE_MAX_CHARS = 280

export type ThreadSpeaker = "user" | "admin" | "other" | "bot"

export interface ThreadTurn {
  at: number
  speaker: ThreadSpeaker
  text: string
}

const THREAD_LABEL: Record<ThreadSpeaker, string> = {
  user: "该用户",
  admin: "群管",
  other: "群友",
  bot: "客服",
}

export function speakerOf(
  role: string | null,
  userId: string,
  currentUserId: string
): ThreadSpeaker {
  if (role === "bot") return "bot"
  if (userId === currentUserId) return "user"
  if (role === "owner" || role === "admin") return "admin"
  return "other"
}

export interface ThreadSourceMessage {
  userId: string
  senderRole: string | null
  text: string
  createdAt: number
}

/**
 * 拼出供模型理解指代的短线程。
 * omitUserAfterTs：该用户在此时间之后的发言已经写进「当前消息」，这里去掉，避免两处各说一遍。
 */
export function assembleThread(input: {
  messages: ThreadSourceMessage[]
  botReplies: { text: string; createdAt: number }[]
  userId: string
  omitUserAfterTs?: number
}): ThreadTurn[] {
  const turns: ThreadTurn[] = []
  for (const m of input.messages) {
    if (!m.text.trim()) continue
    if (
      input.omitUserAfterTs != null &&
      m.userId === input.userId &&
      m.createdAt > input.omitUserAfterTs
    ) {
      continue
    }
    turns.push({
      at: m.createdAt,
      speaker: speakerOf(m.senderRole, m.userId, input.userId),
      text: m.text,
    })
  }
  for (const reply of input.botReplies) {
    if (!reply.text.trim()) continue
    turns.push({ at: reply.createdAt, speaker: "bot", text: reply.text })
  }
  return selectThreadTurns(turns)
}

/** 该用户最近几句必留，再配最近的群管/群友/客服，避免热闹群把追问的上文挤掉。 */
export function selectThreadTurns(turns: ThreadTurn[]): ThreadTurn[] {
  const sorted = [...turns].sort((a, b) => a.at - b.at)
  const users = sorted
    .filter((t) => t.speaker === "user")
    .slice(-THREAD_USER_LINES)
  const others = sorted
    .filter((t) => t.speaker !== "user")
    .slice(-THREAD_OTHER_LINES)
  const merged = [...users, ...others].sort((a, b) => a.at - b.at)
  return clipThreadTurns(
    merged,
    THREAD_CONTEXT_MAX_CHARS,
    THREAD_LINE_MAX_CHARS
  )
}

function threadLineCost(turn: ThreadTurn): number {
  return THREAD_LABEL[turn.speaker].length + turn.text.length + 4
}

/** 超预算时先丢最旧的他人发言，该用户的话最后才丢。 */
function clipThreadTurns(
  turns: ThreadTurn[],
  maxChars: number,
  lineMax: number
): ThreadTurn[] {
  const kept = turns
    .map((t) => ({ ...t, text: normalizeLine(t.text, lineMax) }))
    .filter((t) => t.text.length > 0)
  let total = kept.reduce((sum, t) => sum + threadLineCost(t), 0)
  while (kept.length > 1 && total > maxChars) {
    const other = kept.findIndex((t) => t.speaker !== "user")
    const [dropped] = kept.splice(other === -1 ? 0 : other, 1)
    total -= threadLineCost(dropped)
  }
  if (kept.length === 1 && total > maxChars) {
    const only = kept[0]
    const room = Math.max(1, maxChars - THREAD_LABEL[only.speaker].length - 4)
    const text =
      only.text.length > room ? `${only.text.slice(0, room - 1)}…` : only.text
    return [{ ...only, text }]
  }
  return kept
}

/**
 * 无上文时原样返回当前正文，避免给独立问题套空壳。
 * 有上文时标出说话人；当前为空（纯 @）用占位，让模型去看线程。
 */
export function formatThreadContext(
  turns: ThreadTurn[],
  currentBody: string
): string {
  if (!turns.length) return currentBody.trim()
  const cur = currentBody.trim() ? currentBody.trim() : EMPTY_AT_PLACEHOLDER
  const lines = turns
    .map((t) => `- ${THREAD_LABEL[t.speaker]}: ${t.text}`)
    .join("\n")
  return `${THREAD_HEADER}\n${lines}\n${CURRENT_MESSAGE_HEADER}\n${cur}`
}
