import { bus } from "../core/bus"
import type { ReplyReady } from "../core/chat/events"
import { isNoAnswerText } from "../model/prompt"

export interface ReplyMapperDeps {
  /** 单条字数上限;超出按句号/换行拆条(自动保持 Markdown 代码块闭合)。0 = 不拆。默认 900 */
  maxChars?: number
}

/**
 * 统计 prefix 文本结束时是否处于未闭合的 Markdown 围栏代码块(` ```lang `)，
 * 若未闭合则返回开围栏首行(如 ` ```ts `)以便在当前块末尾补闭合、下一块开头重开。
 */
function openCodeFenceAtEnd(prefix: string): string | null {
  let openFence: string | null = null
  const lines = prefix.split("\n")
  for (const line of lines) {
    const trimmed = line.trimStart()
    const m = trimmed.match(/^(`{3,})([^\s`]*)/)
    if (!m) continue
    const ticks = m[1]!
    const lang = m[2] ?? ""
    if (openFence === null) {
      openFence = `${ticks}${lang}`
    } else if (trimmed.startsWith(ticks.slice(0, 3))) {
      openFence = null
    }
  }
  return openFence
}

/** 尽量在标点/换行处切开，避免硬截断半句，并保持 Markdown 围栏代码块在每条分片中语法完整 */
export function splitReply(text: string, maxChars: number): string[] {
  if (maxChars <= 0 || text.length <= maxChars) return [text]
  const parts: string[] = []
  let rest = text
  while (rest.length > maxChars) {
    // 为代码块自动补闭合预留最多 4 字符(`\n``` `)余量
    const budget = Math.max(16, maxChars)
    const window = rest.slice(0, budget)
    let cut = Math.max(
      window.lastIndexOf("。"),
      window.lastIndexOf("！"),
      window.lastIndexOf("？"),
      window.lastIndexOf("\n"),
      window.lastIndexOf("；"),
      window.lastIndexOf("，")
    )
    if (cut < budget * 0.4) cut = budget
    else cut = cut + 1

    let head = rest.slice(0, cut).trim()
    let tail = rest.slice(cut).trim()
    const unclosedFence = openCodeFenceAtEnd(head)
    if (unclosedFence && tail.length > 0) {
      head = `${head}\n\`\`\``
      tail = `${unclosedFence}\n${tail}`
    }
    if (head) parts.push(head)
    rest = tail
  }
  if (rest) parts.push(rest)
  return parts.filter(Boolean)
}

export function registerReplyMapper(deps: ReplyMapperDeps = {}): () => void {
  const maxChars = deps.maxChars ?? 900

  const onReply = (r: ReplyReady) => {
    // 最终出站闸门:任何路径若仍把哨兵放进 reply.ready,在此吞掉,绝不 action.send。
    if (isNoAnswerText(r.text)) return
    const chunks = splitReply(r.text, maxChars).filter(
      (t) => !isNoAnswerText(t)
    )
    if (chunks.length === 0) return
    const root = r.deliveryKey ?? `reply:${Date.now()}:${Math.random()}`
    const resolutionKey = r.resolutionKey
    bus.emit("delivery.planned", {
      deliveryKey: root,
      resolutionKey,
      chunkCount: chunks.length,
    })
    chunks.forEach((text, i) => {
      bus.emit("action.send", {
        channel: r.channel,
        chatId: r.chatId,
        text,
        // 仅首条引用原消息,避免刷一串 reply
        replyToId: i === 0 ? r.replyToId : undefined,
        deliveryKey: `${root}/${i}`,
        resolutionKey,
        chunkIndex: i,
        chunkCount: chunks.length,
      })
    })
  }
  bus.on("reply.ready", onReply)
  return () => bus.off("reply.ready", onReply)
}
