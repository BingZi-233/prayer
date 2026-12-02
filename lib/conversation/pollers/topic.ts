import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk"
import { emitErrorSafely } from "../../core/bus"
import { logger } from "../../core/logger"
import { errorMessage } from "../../core/log-context"
import type { Repo } from "../../core/db/repo"
import { DEFAULT_QUERY_TIMEOUT_MS } from "../../model/timeout"
import { runModelTask } from "../../model/model-task"
import { previewJsonPayload } from "../../model/json-output"
import { textNearlySame } from "../../knowledge/reflection/poller"
import {
  isNewSensitiveError,
  sanitizeForModel,
} from "../../model/sanitize-input"
import type { ChannelId } from "../../core/chat/types"
import type { ChatRef } from "../../core/chat/enabled-chats"
import {
  resolveBrand,
  type BrandInput,
  type BrandProfile,
} from "../../core/brand"
import {
  buildTopicSystem,
  classifyItems,
  TOPIC_SCHEMA,
} from "./topic-classifier"
import { liveHub } from "../../core/live/hub"

export { classifyItems, type ClassifyItem } from "./topic-classifier"

export interface TopicPollerDeps {
  repo: Repo
  /** 统一生效会话 */
  enabledChats: ChatRef[]
  scanMs?: number
  settleMs?: number
  windowMax?: number
  topicPromptMax?: number
  queryFn?: typeof sdkQuery
  /** 用于限定主题统计范围的品牌身份。 */
  brand?: BrandInput
  /** LLM(drainQuery)硬超时毫秒;<=0 关闭。默认 180s,防 relay 挂起静默停摆 */
  queryTimeoutMs?: number
  now?: () => number
  /**
   * per-chat 旁路是否可用（ChannelRegistry 注入）。
   * 缺省恒 true。
   */
  isBypassEnabled?: (channel: ChannelId, chatId: string) => boolean
}

interface Resolved {
  repo: Repo
  enabledChats: ChatRef[]
  settleMs: number
  windowMax: number
  topicPromptMax: number
  queryFn: typeof sdkQuery
  brand: BrandProfile
  queryTimeoutMs: number
  now: () => number
  isBypassEnabled: (channel: ChannelId, chatId: string) => boolean
}

function resolve(deps: TopicPollerDeps): Resolved {
  return {
    repo: deps.repo,
    enabledChats: deps.enabledChats,
    settleMs: deps.settleMs ?? 60_000,
    windowMax: deps.windowMax ?? 50,
    topicPromptMax: deps.topicPromptMax ?? 40,
    queryFn: deps.queryFn ?? sdkQuery,
    brand: resolveBrand(deps.brand),
    queryTimeoutMs: deps.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS,
    now: deps.now ?? (() => Date.now()),
    isBypassEnabled: deps.isBypassEnabled ?? (() => true),
  }
}

async function scanOnce(d: Resolved): Promise<void> {
  const now = d.now()
  const until = now - d.settleMs
  if (until <= 0) return

  // 归并候选池对全部 chat 同值:每轮扫描取一次,循环内用副本(push 回填互不影响)
  const basePool = d.repo.questionTopics(500)

  for (const { channel, chatId } of d.enabledChats) {
    // 旁路降级：由 channel.isBypassEnabled 决定
    if (!d.isBypassEnabled(channel, chatId)) continue
    const cursor = d.repo.topicCursor(channel, chatId)
    if (until <= cursor) continue
    // 提到 try 外:new_sensitive 时需用本批 msgs 推进游标,避免整群卡死
    let msgs: {
      userId: string
      text: string
      createdAt: number
      messageId: string | null
    }[] = []
    try {
      msgs = d.repo
        .groupMemberMessagesBetween(channel, chatId, cursor, until)
        .filter((m) => m.text.trim())
        .slice(0, d.windowMax)
      if (!msgs.length) {
        // 空窗口也推进游标 → 防止沉默会话把 minTopicCursor/prune 卡在 0
        d.repo.setTopicCursor(channel, chatId, until)
        continue
      }
      // 近义归并候选池:取更大集合(本地 textNearlySame 比对无 LLM 成本),
      // 防近义老主题掉出 LLM 提示窗口(top-N)后被重复新建。LLM 提示仍只喂前 N 控 prompt 体积。
      const mergePool = [...basePool]
      const topics = mergePool.slice(0, d.topicPromptMax)
      const existingIds = new Set(topics.map((t) => t.id))
      const topicBlock =
        topics.length > 0
          ? topics
              .map((t) =>
                JSON.stringify({
                  id: t.id,
                  title: sanitizeForModel(t.title),
                })
              )
              .join("\n")
          : ""
      // 送模型前剔除敏感词;occurrence 仍写 DB 原文
      const qBlock = msgs
        .map((m, i) => JSON.stringify({ i, text: sanitizeForModel(m.text) }))
        .join("\n")
      const prompt = `<EXISTING_TOPICS_JSONL>\n${topicBlock}\n</EXISTING_TOPICS_JSONL>\n\n<MESSAGES_JSONL>\n${qBlock}\n</MESSAGES_JSONL>\n\n任务:按系统规则归类并返回结构化结果。`

      const { text: out, structuredOutput } = await runModelTask({
        site: "topic",
        systemPrompt: buildTopicSystem(d.brand),
        prompt,
        timeoutMs: d.queryTimeoutMs,
        queryFn: d.queryFn,
        outputFormat: { type: "json_schema", schema: TOPIC_SCHEMA },
      })

      // structured 优先 + 文本 JSON 兜底;皆无则本会话不推进,下轮重试
      const classified = classifyItems(
        structuredOutput,
        msgs.length,
        existingIds,
        out
      )
      if (classified === null) {
        const preview = previewJsonPayload(structuredOutput, out)
        logger.warn(
          `LLM 归类输出解析失败 len=${out.length} structured=${structuredOutput != null} 预览: ${preview || "(空)"}`,
          { scope: "topic", raw: `${channel}:${chatId}` }
        )
        continue
      }

      // 推进到本批实际取到的最大 created_at。
      // 极端边界:单窗口 >windowMax 且第 windowMax 条与下一条 created_at 同毫秒时,
      // 理论上可能漏一条(下轮 cursor > 其 ts),概率可忽略,不特殊处理。
      const maxTs = msgs[msgs.length - 1].createdAt
      // 原子性:新建主题 + 插 occurrences + 推进游标同事务,全成功才提交。
      // 批内中途抛错 → 整体回滚,游标不动,下轮重跑整批,避免 occurrence 重复计数(无去重)。
      d.repo.transaction(() => {
        for (const c of classified) {
          const m = msgs[c.i]
          if (!m) continue
          let topicId: number
          if (c.topicId != null) {
            topicId = c.topicId
          } else {
            // newTitle:与候选池近义则归并,否则新建(insertQuestionTopic 同名复用)
            const near = mergePool.find((t) =>
              textNearlySame(t.title, c.newTitle!)
            )
            if (near) {
              topicId = near.id
            } else {
              topicId = d.repo.insertQuestionTopic(c.newTitle!, now)
              // 回填候选池:同批后续近义项归并到此,防批内重复新建
              mergePool.push({ id: topicId, title: c.newTitle! })
              // 同步回填整轮基池:后续 chat 的近义判定也能看到,补上
              // 「基池只取一次」丢失的跨群去重
              basePool.push({ id: topicId, title: c.newTitle! })
            }
          }
          d.repo.insertQuestionOccurrence(
            topicId,
            channel,
            chatId,
            m.userId,
            m.text,
            m.createdAt
          )
          d.repo.touchQuestionTopic(topicId, now)
        }
        d.repo.setTopicCursor(channel, chatId, maxTs)
      })
    } catch (err) {
      // MiniMax 敏感审核:清洗后仍可能漏网。跳过本批推进游标,避免每 5 分钟重撞同一批。
      // 不发 error.occurred → 避免 error-handler 向整群广播「系统繁忙」。
      if (isNewSensitiveError(err)) {
        const skipTo = msgs.length ? msgs[msgs.length - 1].createdAt : until
        d.repo.setTopicCursor(channel, chatId, skipTo)
        logger.warn(
          `new_sensitive 跳过本批 n=${msgs.length} cursor→${skipTo}: ${errorMessage(err).split("\n")[0].slice(0, 200)}`,
          { scope: "topic", channel, chatId }
        )
        continue
      }
      emitErrorSafely({
        scope: "topic",
        err,
        channel,
        chatId,
        userVisible: false,
      })
    }
  }
}

export async function runScan(deps: TopicPollerDeps): Promise<void> {
  await scanOnce(resolve(deps))
}

export function registerTopicPoller(deps: TopicPollerDeps): () => void {
  const d = resolve(deps)
  const scanMs = deps.scanMs ?? 300_000
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void scanOnce(d)
      .catch((err) =>
        emitErrorSafely({ scope: "topic", err, userVisible: false })
      )
      .finally(() => {
        running = false
        liveHub.notify("ranking")
      })
  }, scanMs)
  return () => clearInterval(timer)
}
