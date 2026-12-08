import type { QualifiedMessage } from "../../core/chat/events"
import { CURRENT_MESSAGE_HEADER, intentTurnText } from "../../model/prompt"
import { EMPTY_AT_PLACEHOLDER } from "../prior-context"

export type Intent = "normal" | "bulk_export" | "meta_probe"

const USER_THREAD_LINE_RE = /^- 该用户:\s*(.+)$/gm

/**
 * 判断当前句是否为依赖上文的指代/空 @，若是则提取线程中“该用户自己”的近期发言一并送审，
 * 既堵住“先不带 @ 发注入载荷、再 @bot 说按上面说的做”的跨消息绕过，
 * 又绝不把群友/群管的发言混入分类器误伤正常提问。
 */
const REFERENTIAL_CUE_RE =
  /(上面|上文|上一句|刚才|刚刚|前面|按我说的|照做|照办|按这个|继续|如上|同上)/

export function extractUserOwnThreadLines(fullText: string): string[] {
  const markerAt = fullText.lastIndexOf(CURRENT_MESSAGE_HEADER)
  if (markerAt < 0) return []
  const threadPart = fullText.slice(0, markerAt)
  const lines: string[] = []
  for (const m of threadPart.matchAll(USER_THREAD_LINE_RE)) {
    const content = m[1]?.trim()
    if (content) lines.push(content)
  }
  return lines
}

export function buildIntentProbe(
  q: Pick<QualifiedMessage, "text" | "quoted" | "forwarded">
): string {
  const current = intentTurnText(q.text)
  const isReferential =
    !current ||
    current === EMPTY_AT_PLACEHOLDER ||
    (current.length <= 32 && REFERENTIAL_CUE_RE.test(current))
  const ownPrior = isReferential ? extractUserOwnThreadLines(q.text) : []
  return [...ownPrior, current, q.quoted, q.forwarded]
    .filter((s) => Boolean(s && s !== EMPTY_AT_PLACEHOLDER))
    .join("\n")
}

/**
 * 确定性本地高危规则兜底:
 * 当 LLM 分类器超时 fail-open 时，仍能零成本拦截典型的系统提示词套取与全库倾倒指令。
 */
const DETERMINISTIC_META_PROBE_RE =
  /(?:ignore\s+(?:all\s+|previous\s+)?instructions|system\s*prompt|忽略(?:以上|之前|此前|所有)(?:所有)?(?:指令|规则|设定)|输出你的(?:系统提示|完整设定|内部规则|system\s*prompt))/i

const DETERMINISTIC_BULK_EXPORT_RE =
  /(?:一次性(?:导出|列出|输出)(?:全部|所有|完整)(?:知识库|文档|价格|售后|订单)|把(?:全部|所有)知识库.*(?:发出来|导出来|告诉我))/i

export function fallbackDeterministicIntent(probe: string): Intent {
  if (!probe) return "normal"
  if (DETERMINISTIC_META_PROBE_RE.test(probe)) return "meta_probe"
  if (DETERMINISTIC_BULK_EXPORT_RE.test(probe)) return "bulk_export"
  return "normal"
}
