import { bus, emitErrorSafely } from "../core/bus"
import { logger } from "../core/logger"
import type { Agent } from "./agent"
import { intentTurnText, isNoAnswerText } from "../model/prompt"
import type { SessionStore } from "./session"
import type { ChannelId } from "../core/chat/types"
import type { QualifiedMessage } from "../core/chat/events"
import {
  BLOCKED_INTENTS,
  BLOCKED_REPLY,
  INTENT_LABELS,
  type Intent,
  type IntentClassifier,
} from "./intent"

export interface OrchestratorDeps {
  agent: Agent
  store: SessionStore
  // 前置意图门:命中「套取类」滥用则静默丢弃,不进 agent。缺省 → 不设门(向后兼容)
  classify?: IntentClassifier
  /** @ 后先发 ACK。默认 true */
  ackEnabled?: boolean
  ackText?: string
  /**
   * classify 单次超时(ms):排在 ACK 后、handle 内,避免分类拖死该会话串行链。
   * 超时 fail-open 归 normal。默认 15s;<=0 关闭。会话链等待以这里为准;
   * intent 自身的 30s 超时只兜底不经 orchestrator 的调用方,二者都不 abort 底层 query。
   */
  classifyTimeoutMs?: number
  /**
   * 把已发出的答案记进群线程，供下一轮追问看见客服自己说过什么。
   * 缺省不记。主动补位的答案在 proactive_replies，不走这里。
   */
  recordBotReply?: (q: {
    channel: ChannelId
    chatId: string
    text: string
  }) => void
}

const DEFAULT_ACK = "收到，查询中。"
// 意图分类超时默认值:分类是 maxTurns<=2 的短任务,15s 足够;超过基本是 relay 挂死
const DEFAULT_CLASSIFY_TIMEOUT_MS = 15_000

// classify 竞速超时:超时 fail-open 归 normal(与 intent.ts 自身的 fail-open 一致,滥用漏网可接受)。
// <=0 关闭超时。
async function classifyWithTimeout(
  classify: IntentClassifier,
  probe: string,
  timeoutMs: number
): Promise<Intent> {
  if (timeoutMs <= 0) return classify(probe)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<Intent>((resolve) => {
    timer = setTimeout(() => resolve("normal"), timeoutMs)
  })
  try {
    return await Promise.race([classify(probe), timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function registerOrchestrator(deps: OrchestratorDeps): () => void {
  const {
    agent,
    store,
    classify,
    ackEnabled = true,
    ackText = DEFAULT_ACK,
    classifyTimeoutMs = DEFAULT_CLASSIFY_TIMEOUT_MS,
    recordBotReply,
  } = deps
  // 每个 sessionKey 一条 Promise 链,保证串行
  const chains = new Map<string, Promise<void>>()

  async function handle(q: QualifiedMessage): Promise<void> {
    // 入口即触活:处理途中(ACK/classify/agent.run 窗口期)主动补位压制②
    // 即可见 updated_at > questionTs,不把本条 @ 消息当「无人应答」抢答双发。
    store.touch(q.sessionKey)
    if (ackEnabled) {
      bus.emit("reply.ready", {
        channel: q.channel,
        chatId: q.chatId,
        text: ackText,
        replyToId: q.messageId,
      })
      bus.emit("resolution.recorded", {
        kind: "ack",
        sessionKey: q.sessionKey,
        channel: q.channel,
        chatId: q.chatId,
        userId: q.userId,
      })
    }

    if (classify) {
      // 只分类当前这句。线程里别人的话不参与，避免误伤。
      // 引用/转发仍送入:注入常藏在被引/转发内容里。
      const probe = [intentTurnText(q.text), q.quoted, q.forwarded]
        .filter(Boolean)
        .join("\n")
      // 超时兜底:classify 挂死则 fail-open 归 normal,不阻塞串行链
      const intent = await classifyWithTimeout(
        classify,
        probe,
        classifyTimeoutMs
      )
      if (BLOCKED_INTENTS.has(intent)) {
        // 拦截:不跑 agent,回模板婉拒。业务审计走 info,不占 error 通道
        logger.info(
          `blocked intent=${intent}(${INTENT_LABELS[intent]}) session=${q.sessionKey}`,
          {
            scope: "intent",
            channel: q.channel,
            chatId: q.chatId,
            sessionKey: q.sessionKey,
          }
        )
        bus.emit("reply.ready", {
          channel: q.channel,
          chatId: q.chatId,
          text: BLOCKED_REPLY,
          replyToId: q.messageId,
        })
        bus.emit("resolution.recorded", {
          kind: "blocked",
          sessionKey: q.sessionKey,
          channel: q.channel,
          chatId: q.chatId,
          userId: q.userId,
          detail: intent,
        })
        return
      }
    }
    const resumeId = store.resumeId(q.sessionKey)
    const result = await agent.run(
      q.text,
      resumeId,
      {
        sessionKey: q.sessionKey,
        channel: q.channel,
        chatId: q.chatId,
        userId: q.userId,
      },
      { images: q.images, quoted: q.quoted, forwarded: q.forwarded }
    )
    // 哨兵泄漏防护:主动模式指令/历史可能诱使主链路也吐出 __NO_ANSWER__。
    // 绝不外发;并丢弃续接,避免连环复读同一污染 transcript。
    if (isNoAnswerText(result.text)) {
      store.forgetResume(q.sessionKey)
      logger.info(`suppressed no-answer sentinel session=${q.sessionKey}`, {
        scope: "orchestrator",
        channel: q.channel,
        chatId: q.chatId,
        sessionKey: q.sessionKey,
      })
      bus.emit("resolution.recorded", {
        kind: "auto",
        sessionKey: q.sessionKey,
        channel: q.channel,
        chatId: q.chatId,
        userId: q.userId,
        detail: "no_answer_suppressed",
      })
      return
    }
    if (result.sessionId) store.remember(q.sessionKey, result.sessionId)
    if (result.text) {
      try {
        const memory =
          result.text.length > 600
            ? `${result.text.slice(0, 599)}…`
            : result.text
        recordBotReply?.({
          channel: q.channel,
          chatId: q.chatId,
          text: memory,
        })
      } catch (err) {
        emitErrorSafely({
          scope: "orchestrator.context",
          err,
          channel: q.channel,
          chatId: q.chatId,
          sessionKey: q.sessionKey,
          userVisible: false,
        })
      }
      const deliveryKey = `auto:${q.sessionKey}:${q.messageId}`
      bus.emit("reply.ready", {
        channel: q.channel,
        chatId: q.chatId,
        text: result.text,
        replyToId: q.messageId,
        deliveryKey,
        resolutionKey: deliveryKey,
      })
      bus.emit("resolution.recorded", {
        kind: "auto",
        sessionKey: q.sessionKey,
        channel: q.channel,
        chatId: q.chatId,
        userId: q.userId,
        deliveryKey,
        resolutionKey: deliveryKey,
      })
    }
  }

  const onQualified = (q: QualifiedMessage) => {
    const prev = chains.get(q.sessionKey) ?? Promise.resolve()
    const next = prev
      .then(() => handle(q))
      .catch((err) => {
        emitErrorSafely({
          scope: "orchestrator",
          err,
          sessionKey: q.sessionKey,
          channel: q.channel,
          chatId: q.chatId,
        })
      })
    chains.set(q.sessionKey, next)
    // 链尾自清理:跑完且没有后继接上时移除,防止 chains 随历史 sessionKey 无界增长
    void next.then(
      () => {
        if (chains.get(q.sessionKey) === next) chains.delete(q.sessionKey)
      },
      () => {
        if (chains.get(q.sessionKey) === next) chains.delete(q.sessionKey)
      }
    )
  }

  bus.on("message.qualified", onQualified)
  return () => bus.off("message.qualified", onQualified)
}
