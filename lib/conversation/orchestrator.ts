import { bus, emitErrorSafely } from "../core/bus"
import { logger } from "../core/logger"
import type { Agent } from "./agent"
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
import {
  buildIntentProbe,
  fallbackDeterministicIntent,
} from "./judges/intent-guard"
import { judgeAgentOutcome } from "./judges/outcome-judge"

export interface OrchestratorDeps {
  agent: Agent
  store: SessionStore
  // 前置意图门:命中「套取类」滥用则拦截不进 agent。缺省 → 不设门(向后兼容)
  classify?: IntentClassifier
  /** @ 后先发 ACK。默认 true */
  ackEnabled?: boolean
  ackText?: string
  /** 失败兜底回复附带的支持链接 */
  supportUrl?: string
  /**
   * classify 单次超时(ms):排在 ACK 后、handle 内,避免分类拖死该会话串行链。
   * 超时通过 AbortController 取消底层子进程，并走确定性高危兜底后 fail-open 归 normal。
   * 默认 15s;<=0 关闭。
   */
  classifyTimeoutMs?: number
  /**
   * 把已发出的完整答案记进群线程，供下一轮追问看见客服自己说过什么。
   * 缺省不记。主动补位的答案在 proactive_replies，不走这里。
   */
  recordBotReply?: (q: {
    channel: ChannelId
    chatId: string
    text: string
  }) => void
}

const DEFAULT_ACK = "收到，查询中。"
const DEFAULT_CLASSIFY_TIMEOUT_MS = 15_000

async function classifyWithTimeout(
  classify: IntentClassifier,
  probe: string,
  timeoutMs: number,
  parentSignal: AbortSignal
): Promise<Intent> {
  const controller = new AbortController()
  const onParentAbort = () => controller.abort()
  if (parentSignal.aborted) controller.abort()
  else parentSignal.addEventListener("abort", onParentAbort, { once: true })

  const runClassify = () =>
    classify.withAbort ? classify.withAbort(probe, controller) : classify(probe)

  if (timeoutMs <= 0) {
    try {
      return await runClassify()
    } finally {
      parentSignal.removeEventListener("abort", onParentAbort)
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<Intent>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(fallbackDeterministicIntent(probe))
    }, timeoutMs)
  })
  try {
    return await Promise.race([runClassify(), timeout])
  } finally {
    if (timer) clearTimeout(timer)
    parentSignal.removeEventListener("abort", onParentAbort)
  }
}

export function registerOrchestrator(deps: OrchestratorDeps): () => void {
  const {
    agent,
    store,
    classify,
    ackEnabled = true,
    ackText = DEFAULT_ACK,
    supportUrl,
    classifyTimeoutMs = DEFAULT_CLASSIFY_TIMEOUT_MS,
    recordBotReply,
  } = deps
  // 每个 sessionKey 一条 Promise 链,保证串行
  const chains = new Map<string, Promise<void>>()
  // 活跃回合取消表:Runtime 停机/重载时统一 abort 在途 LLM 调用，阻止孤儿回复穿透到新一代 Runtime
  const activeAborts = new Set<AbortController>()
  let disposed = false

  async function handle(q: QualifiedMessage): Promise<void> {
    if (disposed) return
    // 串行链排队等待期间会话可能已被切入人工模式，再次核验避免抢答
    if (store.isHumanMode(q.sessionKey)) return

    // 先按真实上次 AI 回复时间读取 resumeId，再调用 beginTurn 刷活跃时间并取并发纪元 epoch
    const resumeId = store.resumeId(q.sessionKey)
    const { epoch, humanMode } = store.beginTurn(q.sessionKey)
    if (humanMode) return

    const turnAbort = new AbortController()
    activeAborts.add(turnAbort)
    try {
      if (ackEnabled) {
        bus.emit("resolution.recorded", {
          kind: "ack",
          sessionKey: q.sessionKey,
          channel: q.channel,
          chatId: q.chatId,
          userId: q.userId,
        })
        bus.emit("reply.ready", {
          channel: q.channel,
          chatId: q.chatId,
          text: ackText,
          replyToId: q.messageId,
        })
      }

      if (classify) {
        const probe = buildIntentProbe(q)
        const intent = await classifyWithTimeout(
          classify,
          probe,
          classifyTimeoutMs,
          turnAbort.signal
        )
        if (disposed || turnAbort.signal.aborted) return
        if (BLOCKED_INTENTS.has(intent)) {
          store.completeTurnIfEpoch(q.sessionKey, epoch)
          logger.info(
            `blocked intent=${intent}(${INTENT_LABELS[intent]}) session=${q.sessionKey}`,
            {
              scope: "intent",
              channel: q.channel,
              chatId: q.chatId,
              sessionKey: q.sessionKey,
            }
          )
          bus.emit("resolution.recorded", {
            kind: "blocked",
            sessionKey: q.sessionKey,
            channel: q.channel,
            chatId: q.chatId,
            userId: q.userId,
            detail: intent,
          })
          bus.emit("reply.ready", {
            channel: q.channel,
            chatId: q.chatId,
            text: BLOCKED_REPLY,
            replyToId: q.messageId,
          })
          return
        }
      }

      if (disposed || store.isHumanMode(q.sessionKey)) return

      const result = await agent.run(
        q.text,
        resumeId,
        {
          sessionKey: q.sessionKey,
          channel: q.channel,
          chatId: q.chatId,
          userId: q.userId,
        },
        {
          images: q.images,
          quoted: q.quoted,
          forwarded: q.forwarded,
          signal: turnAbort.signal,
        }
      )

      if (disposed || turnAbort.signal.aborted) return

      const outcome = judgeAgentOutcome(result, { supportUrl })

      if (outcome.kind === "no_answer_sentinel") {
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
        // 若此前已向客户发出「收到，查询中。」，补一条礼貌说明避免客户干等无下文
        if (ackEnabled && !store.isHumanMode(q.sessionKey)) {
          bus.emit("reply.ready", {
            channel: q.channel,
            chatId: q.chatId,
            text: "暂未检索到确切依据；请补充具体问题描述或报错截图，也可 @我 发送「人工」转接客服。",
            replyToId: q.messageId,
          })
        }
        return
      }

      if (outcome.kind === "agent_failed") {
        // 失败回合绝不覆盖 resume_id、不写入群上下文记忆、不伪造为 auto 自动解决成功
        const stillValid = store.completeTurnIfEpoch(q.sessionKey, epoch)
        if (!stillValid) return
        const deliveryKey = `error:${q.sessionKey}:${q.messageId}`
        bus.emit("resolution.recorded", {
          kind: "error",
          sessionKey: q.sessionKey,
          channel: q.channel,
          chatId: q.chatId,
          userId: q.userId,
          detail: "agent_run_failed",
          deliveryKey,
          resolutionKey: deliveryKey,
        })
        bus.emit("reply.ready", {
          channel: q.channel,
          chatId: q.chatId,
          text: outcome.fallbackReply,
          replyToId: q.messageId,
          deliveryKey,
          resolutionKey: deliveryKey,
        })
        return
      }

      if (outcome.kind === "empty") {
        store.completeTurnIfEpoch(q.sessionKey, epoch, result.sessionId)
        return
      }

      // 并发纪元校验:若模型执行期间用户已重置对话或转入人工接待，丢弃过时结果不抢答
      const committed = store.completeTurnIfEpoch(
        q.sessionKey,
        epoch,
        outcome.kind === "answered" ? result.sessionId : undefined
      )
      if (!committed) {
        logger.info(
          `dropped stale reply (epoch changed or human mode) session=${q.sessionKey}`,
          {
            scope: "orchestrator",
            channel: q.channel,
            chatId: q.chatId,
            sessionKey: q.sessionKey,
          }
        )
        return
      }

      if (outcome.kind === "answered") {
        try {
          const memory =
            outcome.replyText.length > 600
              ? `${outcome.replyText.slice(0, 599)}…`
              : outcome.replyText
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
      }

      // 先写 resolution.recorded 再发 reply.ready，确保同步触发的 delivery.planned / delivery.recorded
      // 在数据库中总能命中已创建的 resolution_events 行
      const deliveryKey = `auto:${q.sessionKey}:${q.messageId}`
      bus.emit("resolution.recorded", {
        kind: "auto",
        sessionKey: q.sessionKey,
        channel: q.channel,
        chatId: q.chatId,
        userId: q.userId,
        ...(outcome.kind === "agent_partial" ? { detail: "partial" } : {}),
        deliveryKey,
        resolutionKey: deliveryKey,
      })
      bus.emit("reply.ready", {
        channel: q.channel,
        chatId: q.chatId,
        text: outcome.replyText,
        replyToId: q.messageId,
        deliveryKey,
        resolutionKey: deliveryKey,
      })
    } finally {
      activeAborts.delete(turnAbort)
    }
  }

  const onQualified = (q: QualifiedMessage) => {
    if (disposed) return
    const prev = chains.get(q.sessionKey) ?? Promise.resolve()
    const next = prev
      .then(() => handle(q))
      .catch((err) => {
        if (disposed) return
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
  return () => {
    disposed = true
    bus.off("message.qualified", onQualified)
    for (const ctrl of activeAborts) {
      try {
        ctrl.abort()
      } catch {
        /* ignore */
      }
    }
    activeAborts.clear()
    chains.clear()
  }
}
