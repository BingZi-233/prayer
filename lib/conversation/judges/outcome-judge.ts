import { AGENT_FALLBACK_TEXT, type AgentResult } from "../agent"
import { isNoAnswerText } from "../../model/prompt"

export type TurnOutcome =
  | { kind: "no_answer_sentinel" }
  | { kind: "agent_failed"; fallbackReply: string }
  | { kind: "agent_partial"; replyText: string }
  | { kind: "empty" }
  | { kind: "answered"; replyText: string }

export function buildFailureFallbackReply(supportUrl?: string): string {
  const link = supportUrl ? ` 也可访问 ${supportUrl} 查看说明。` : ""
  return `抱歉，当前查询超时或暂时繁忙，未能完成处理。请稍后重试，或 @我 发送「人工」转接客服。${link}`.trim()
}

const PARTIAL_SUFFIX =
  "\n\n（注：响应超时，以上为已生成的部分内容；如需继续请追问或 @我 发送「人工」）"

/**
 * 对 Agent.run 返回结果做严格出口判定:
 * - 显式识别 status === "failed" 或降级兜底串，禁止将其记入群聊机器人记忆或算作“自动解决成功”；
 * - 显式识别 status === "partial" 截断半截话，补充提示且不污染长期上下文；
 * - 拦截 __NO_ANSWER__ 主动模式哨兵泄漏。
 */
export function judgeAgentOutcome(
  result: Pick<AgentResult, "text" | "status">,
  opts: { supportUrl?: string } = {}
): TurnOutcome {
  const raw = (result.text ?? "").trim()

  if (isNoAnswerText(raw)) {
    return { kind: "no_answer_sentinel" }
  }

  if (result.status === "failed" || raw === AGENT_FALLBACK_TEXT) {
    return {
      kind: "agent_failed",
      fallbackReply: buildFailureFallbackReply(opts.supportUrl),
    }
  }

  if (!raw) {
    return { kind: "empty" }
  }

  if (result.status === "partial") {
    return {
      kind: "agent_partial",
      replyText: `${raw}${PARTIAL_SUFFIX}`,
    }
  }

  return {
    kind: "answered",
    replyText: result.text,
  }
}
