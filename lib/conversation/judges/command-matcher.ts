export type UserCommandKind = "reset" | "handoff" | "resume_auto" | "help"

/**
 * 剥离首尾空白、常见中英文句末标点与语气符号，避免 `@bot 转人工。` 或 `@bot 重置！` 因标点漏判。
 */
function stripEdgePunctuation(raw: string): string {
  return raw
    .trim()
    .replace(/^[，,。！!？?～~、：:；;·…\s]+/, "")
    .replace(/[，,。！!？?～~、：:；;·…\s]+$/, "")
    .trim()
}

/**
 * 剥离常见礼貌/祈使前缀(仅当剥离后非空时生效)，覆盖“请帮我转人工”、“麻烦找人工客服”等高频自然说法，
 * 同时保持核心词全匹配锚定，绝不误伤“怎么重置密码”、“人工审核一般多久”等业务提问。
 */
const POLITE_PREFIX =
  /^(?:你好|您好|嗨|在吗)?[，,\s]*(?:麻烦帮我找一下|请帮我找一下|麻烦找一下|帮我找一下|请帮我转|麻烦帮我转|请帮我|麻烦帮我|能帮我|可以帮我|帮我转|给我转|帮我|麻烦你|麻烦|请你|请|我要|我想|需要|找一下|呼叫)\s*/i

const RESET_CORE =
  /^(?:重新开始|重置对话|重置会话|重置上下文|重置(?:一下|吧)?|清空(?:对话|上下文)|\/new|\/reset|\/clear)$/i

const HANDOFF_CORE =
  /^(?:(?:转|转接|呼叫|找(?:一下)?|联系)?人工(?:客服|服务|坐席)?(?:吧|一下|呗)?|真人(?:客服)?|找(?:一下)?客服|客服)$/i

const RESUME_AUTO_CORE =
  /^(?:恢复自动(?:客服|答复|回复)?|退出人工(?:模式|客服|接待)?|取消(?:转)?人工|结束人工(?:接待)?|切回(?:自动|机器人)|\/resume)$/i

const HELP_CORE =
  /^(?:帮助|使用帮助|怎么用|使用说明|用法(?:说明)?|指令(?:说明)?|\/help|help)$/i

export function matchUserCommand(text: string): UserCommandKind | null {
  const cleaned = stripEdgePunctuation(text)
  if (!cleaned || cleaned.length > 24) return null

  const candidates = [cleaned]
  const stripped = stripEdgePunctuation(cleaned.replace(POLITE_PREFIX, ""))
  if (stripped && stripped !== cleaned) candidates.push(stripped)

  for (const c of candidates) {
    if (RESET_CORE.test(c)) return "reset"
    if (RESUME_AUTO_CORE.test(c)) return "resume_auto"
    if (HELP_CORE.test(c)) return "help"
    if (HANDOFF_CORE.test(c)) return "handoff"
  }
  return null
}

export function isResetCommand(text: string): boolean {
  return matchUserCommand(text) === "reset"
}

export function isHandoffCommand(text: string): boolean {
  return matchUserCommand(text) === "handoff"
}

export function isResumeAutoCommand(text: string): boolean {
  return matchUserCommand(text) === "resume_auto"
}

export function isHelpCommand(text: string): boolean {
  return matchUserCommand(text) === "help"
}
