import { existsSync } from "node:fs"
import { join } from "node:path"
import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk"
import { bus, emitErrorSafely } from "../../core/bus"
import { logger } from "../../core/logger"
import type { Repo } from "../../core/db/repo"
import { embed as defaultEmbed } from "../../model/embed"
import { KB_DIR, safeKbAbsAt } from "../kb-path"
import {
  applyPromote,
  type PromoteResult,
  type PromoteUnit,
} from "./apply-promote"
import {
  composePromotion,
  MAX_MERGE_CHUNKS,
  type ComposeDoc,
} from "./promote-compose"
import { assertPromotable } from "./promote-gates"
import {
  DEFAULT_EMBED_TIMEOUT_MS,
  DEFAULT_QUERY_TIMEOUT_MS,
  withTimeoutFn,
} from "../../model/timeout"
import type { ChatRef } from "../../core/chat/enabled-chats"
import {
  reflectionMaintenanceKey,
  withReflectionMaintenanceLock,
} from "./maintenance-lock"
import {
  exceedsReviewBudget,
  OVER_REVIEW_BUDGET_REASON,
  reviewUnreviewed,
} from "./promote-review"
import { promotionSourceAnswer } from "./source-context"
import { countsAsEntryFailure, MAX_PROMOTE_ATTEMPTS } from "./promote-failure"
import { liveHub } from "../../core/live/hub"

export { PROMOTE_OUTPUT_SCHEMA } from "./promote-review"

export interface ReflectionPromoterDeps {
  repo: Repo
  adminSurface: ChatRef | null
  /** 升格周期。缺省 24h;≤0 时装配层不注册 */
  promoteMs?: number
  scanMs?: number
  firstDelayMs?: number
  /** 候选条目至少这么多才调 LLM。缺省 1 */
  minEntries?: number
  /** 单轮最多升格条数,防一次冲太猛。缺省 5 */
  maxPerRun?: number
  baseContextK?: number
  notifyAdmin?: boolean
  embed?: (text: string) => Promise<Float32Array>
  queryFn?: typeof sdkQuery
  /** 本地 embed 硬超时毫秒;<=0 关闭。默认 60s */
  embedTimeoutMs?: number
  /** LLM(drainQuery)硬超时毫秒;<=0 关闭。默认 180s,防 relay 挂起静默停摆 */
  queryTimeoutMs?: number
  now?: () => number
  /** 测试可注入升格实现 */
  promoteFn?: typeof applyPromote
  /** 测试可注入成文实现 */
  composeFn?: typeof composePromotion
  /** 成文阶段给模型看的候选**命中条数**(searchBaseKb 返回的是 chunk 命中,
   *  按 doc 去重后文档数可能少于它)。缺省 3。 */
  candidateK?: number
  cwd?: string
}

interface Resolved {
  repo: Repo
  adminSurface: ChatRef | null
  minEntries: number
  maxPerRun: number
  baseContextK: number
  notifyAdmin: boolean
  embed: (text: string) => Promise<Float32Array>
  queryFn: typeof sdkQuery
  queryTimeoutMs: number
  now: () => number
  promoteFn: typeof applyPromote
  composeFn: typeof composePromotion
  candidateK: number
  cwd?: string
}

/**
 * 填默认超时与依赖。定时升格与手动 PATCH 共用这一层,
 * 避免手动路径裸 embed 挂死 HTTP 请求。
 */
export function resolve(deps: ReflectionPromoterDeps): Resolved {
  return {
    repo: deps.repo,
    adminSurface: deps.adminSurface,
    minEntries: deps.minEntries ?? 1,
    maxPerRun: deps.maxPerRun ?? 5,
    baseContextK: deps.baseContextK ?? 3,
    notifyAdmin: deps.notifyAdmin ?? true,
    // embed/LLM 全部套硬超时:挂起的调用只烧掉本轮,下轮重试;不做防护会静默停摆
    embed: withTimeoutFn(
      deps.embedTimeoutMs ?? DEFAULT_EMBED_TIMEOUT_MS,
      deps.embed ?? defaultEmbed
    ),
    queryFn: deps.queryFn ?? sdkQuery,
    queryTimeoutMs: deps.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS,
    now: deps.now ?? (() => Date.now()),
    promoteFn: deps.promoteFn ?? applyPromote,
    composeFn: deps.composeFn ?? composePromotion,
    candidateK: deps.candidateK ?? 3,
    cwd: deps.cwd,
  }
}

/** rel 是否已是磁盘上的真实知识文档 */
function kbDocExists(cwd: string, rel: string): boolean {
  const abs = safeKbAbsAt(join(cwd, KB_DIR), rel)
  return abs !== null && existsSync(abs)
}

export interface PromoteEntryDeps {
  repo: Repo
  chunkId: number
  embed: (text: string) => Promise<Float32Array>
  queryFn?: typeof sdkQuery
  queryTimeoutMs?: number
  composeFn?: typeof composePromotion
  promoteFn?: typeof applyPromote
  candidateK?: number
  cwd?: string
  now?: () => number
}

/**
 * 单条升格:先成文(含归属决策),再落盘入库。
 * 手动 PATCH 与定时升格共用这一条路径——绕过它就会产出不合规的旧格式文档。
 */
export function promoteEntry(deps: PromoteEntryDeps): Promise<PromoteResult> {
  return withReflectionMaintenanceLock(deps.repo, () =>
    promoteEntryUnlocked(deps)
  )
}

async function promoteEntryUnlocked(
  deps: PromoteEntryDeps
): Promise<PromoteResult> {
  const { repo, chunkId } = deps
  const gated = assertPromotable(repo.reflectionEntryDetail(chunkId))
  if (!gated.ok) return gated
  const { entry } = gated

  const sourceAnswer = promotionSourceAnswer(
    entry,
    entry.chatId === "0" ? repo.reflectionEntries() : []
  )
  if (exceedsReviewBudget({ ...entry, answer: sourceAnswer }))
    return { ok: false, reason: OVER_REVIEW_BUDGET_REASON }

  const now = deps.now ?? (() => Date.now())
  const cwd = deps.cwd ?? process.cwd()
  const hits = repo.searchBaseKb(
    await deps.embed(entry.content),
    deps.candidateK ?? 3
  )
  const chunkCounts = new Map(repo.kbDocStats().map((d) => [d.doc, d.chunks]))
  const seen = new Set<string>()
  const candidateDocs: ComposeDoc[] = []
  for (const hit of hits) {
    // 只有 retrieval/ 下的 canonical 文档能承接升格:promoted/ 是历史层,
    // 反思本体已被 searchBaseKb 的 SQL 排除。
    if (!hit.doc.startsWith("retrieval/")) continue
    if (seen.has(hit.doc)) continue
    // 超段文档不做候选:合并会让整份文档重新分块并重新 embed,代价随文档增长
    if ((chunkCounts.get(hit.doc) ?? 0) > MAX_MERGE_CHUNKS) continue
    seen.add(hit.doc)
    candidateDocs.push({
      doc: hit.doc,
      chunks: repo.kbChunksByDoc(hit.doc).map((c) => c.content),
    })
  }

  // composePromotion 的失败契约是两类:校验类失败返回 ok:false(下面这行接住),
  // I/O 与超时类失败直接抛出。这里**不吞**异常——定时路径由 runPromote 的
  // try/catch 兜底(它会 emitErrorSafely 并把本轮标 failed),手动路径由
  // app/api/reflection/route.ts 的外层 try/catch 兜底。别在这里加 catch:
  // 吞掉会让超时既不进错误总线、也不告诉调用方本轮为什么没升格。
  const composed = await (deps.composeFn ?? composePromotion)({
    entry: {
      id: entry.id,
      content: entry.content,
      question: entry.question,
      answer: sourceAnswer,
    },
    candidateDocs,
    queryFn: deps.queryFn ?? sdkQuery,
    queryTimeoutMs: deps.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS,
    now,
    exists: (rel) => kbDocExists(cwd, rel),
  })
  if (!composed.ok) return { ok: false, reason: composed.reason }

  const unit: PromoteUnit = composed.value
  return (deps.promoteFn ?? applyPromote)({
    repo,
    chunkId,
    unit,
    embed: deps.embed,
    cwd: deps.cwd,
    now,
    validateSource: () => {
      const current = repo.reflectionEntryDetail(chunkId)
      return (
        current?.content === entry.content &&
        promotionSourceAnswer(
          current,
          current.chatId === "0" ? repo.reflectionEntries() : []
        ) === sourceAnswer
      )
    },
  })
}

type PromoteRunResult = { considered: number; promoted: number; failed?: true }
type ReflectionEntry = ReturnType<Repo["reflectionEntries"]>[number]
const promotionRoot = globalThis as typeof globalThis & {
  __prayerPromoteRuns?: WeakMap<object, Promise<PromoteRunResult>>
}
const promoteRuns =
  promotionRoot.__prayerPromoteRuns ??
  (promotionRoot.__prayerPromoteRuns = new WeakMap())

export function runPromote(
  deps: ReflectionPromoterDeps
): Promise<PromoteRunResult> {
  const key = reflectionMaintenanceKey(deps.repo)
  const running = promoteRuns.get(key)
  if (running) return running
  const task = withReflectionMaintenanceLock(deps.repo, () =>
    runPromoteUnlocked(deps)
  )
  promoteRuns.set(key, task)
  void task
    .finally(() => {
      if (promoteRuns.get(key) === task) promoteRuns.delete(key)
    })
    .catch(() => {})
  return task
}

/**
 * 自动升格候选:approved 且账本为未评审或 accepted。
 * 存量整理块(chatId=0)只能人工处置:v11 已标 legacy,但缺 meta 行的整理块经
 * LEFT JOIN 显示为 approved + reviewState=null,只看 legacy 会把它误捞进评审,
 * 而且没有 meta 行就记不了账,会每轮重评。所以 legacy 与 chatId=0 都要排除。
 * runPromote 与「立即升格」路由的 candidatesBefore 共用这一口径。
 */
export function isAutoPromoteCandidate(e: ReflectionEntry): boolean {
  return (
    e.status === "approved" &&
    e.chatId !== "0" &&
    (e.reviewState === null || e.reviewState === "accepted")
  )
}

async function runPromoteUnlocked(
  deps: ReflectionPromoterDeps
): Promise<PromoteRunResult> {
  const d = resolve(deps)
  const entries = d.repo.reflectionEntries()
  const live = entries.filter(isAutoPromoteCandidate)
  const accepted = live.filter((e) => e.reviewState === "accepted")
  const unreviewed = live
    .filter((e) => e.reviewState === null)
    .map((entry) => ({
      ...entry,
      answer: promotionSourceAnswer(entry, entries),
    }))
  const considered = accepted.length + unreviewed.length
  // minEntries 只是「攒够再调评审 LLM」的门槛;accepted 积压已评审过,总是成文(仍受 maxPerRun)
  const shouldReview =
    unreviewed.length > 0 && unreviewed.length >= d.minEntries
  if (d.maxPerRun <= 0 || (accepted.length === 0 && !shouldReview))
    return { considered, promoted: 0 }

  const embedCache = new Map<string, Float32Array>()
  const embedCached = async (text: string): Promise<Float32Array> => {
    const cached = embedCache.get(text)
    if (cached) return cached
    const v = await d.embed(text)
    embedCache.set(text, v)
    return v
  }
  let promoted = 0
  let attempted = 0
  let failed = false

  // 单条成文:ok:false 按 promote-failure 分类记账;抛错(超时/I/O)只写 note 不计次
  const composeOne = async (id: number) => {
    attempted++
    try {
      const r = await promoteEntryUnlocked({
        repo: d.repo,
        chunkId: id,
        embed: embedCached,
        queryFn: d.queryFn,
        queryTimeoutMs: d.queryTimeoutMs,
        composeFn: d.composeFn,
        promoteFn: d.promoteFn,
        candidateK: d.candidateK,
        cwd: d.cwd,
        now: d.now,
      })
      if (r.ok && !r.already) {
        promoted++
        if (d.notifyAdmin && d.adminSurface) {
          const preview =
            r.content.slice(0, 40) + (r.content.length > 40 ? "…" : "")
          bus.emit("action.send", {
            channel: d.adminSurface.channel,
            chatId: d.adminSurface.chatId,
            text: `反思自动升格: #${id} → ${r.file}\n${preview}`,
          })
        }
      } else if (!r.ok) {
        failed = true
        d.repo.recordPromoteFailure(
          id,
          r.reason,
          countsAsEntryFailure(r.reason),
          MAX_PROMOTE_ATTEMPTS
        )
        logger.log("warn", `[reflection-promote] 升格 #${id} 失败: ${r.reason}`)
        emitErrorSafely({
          scope: "reflection-promote",
          err: new Error(r.reason),
          userVisible: false,
        })
      }
    } catch (err) {
      failed = true
      d.repo.recordPromoteFailure(
        id,
        "升格调用异常(超时或 I/O),下轮重试",
        false,
        MAX_PROMOTE_ATTEMPTS
      )
      emitErrorSafely({ scope: "reflection-promote", err, userVisible: false })
    }
  }

  // ① 上轮已评审通过、待成文的条目优先,不再重审
  for (const e of accepted) {
    if (attempted >= d.maxPerRun) break
    await composeOne(e.id)
  }

  // ②③ 评审循环(超预算 failed、分批 LLM、本批通过立刻成文)在 promote-review。
  // 超预算不置本轮 failed:有 meta 的条目转 failed 后下轮不再进来,由账本收口。
  if (shouldReview) {
    const reviewed = await reviewUnreviewed({
      repo: d.repo,
      unreviewed,
      embed: embedCached,
      baseContextK: d.baseContextK,
      queryFn: d.queryFn,
      queryTimeoutMs: d.queryTimeoutMs,
      canCompose: () => attempted < d.maxPerRun,
      composeOne,
    })
    if (reviewed.failed) failed = true
  }
  if (promoted > 0)
    logger.log(
      "info",
      `[reflection-promote] ${considered} 候选 → 升格 ${promoted} 条`
    )
  return failed
    ? { considered, promoted, failed: true }
    : { considered, promoted }
}

export function registerReflectionPromoter(
  deps: ReflectionPromoterDeps
): () => void {
  const promoteMs = deps.promoteMs ?? 86_400_000
  const scanMs = deps.scanMs ?? Math.min(promoteMs, 3_600_000)
  const now = deps.now ?? (() => Date.now())
  const repo = deps.repo
  let running = false
  const reportTimerError = (err: unknown) => {
    logger.error(
      `[reflection-promote] timer failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      {
        scope: "reflection-promote.timer",
        raw: err instanceof Error ? err.stack : String(err),
      }
    )
    emitErrorSafely({
      scope: "reflection-promote.timer",
      err,
      userVisible: false,
    })
  }
  const tick = () => {
    if (running) return
    try {
      if (now() - repo.promoteAt() < promoteMs) return
    } catch (err) {
      reportTimerError(err)
      return
    }
    running = true
    logger.log("info", "[reflection-promote] due, running")
    void runPromote(deps)
      // 逐条失败已由评审账本兜底(计次/转 failed),一轮正常结束就推进游标;
      // 只有整轮抛出意外异常才不推进,下次扫描重试
      .then(() => repo.setPromoteAt(now()))
      .catch(reportTimerError)
      .finally(() => {
        running = false
        liveHub.notify("reflection", "overview")
      })
  }
  const timer = setInterval(tick, scanMs)
  // 启动后默认约 45 秒跑首轮
  const kick = setTimeout(tick, deps.firstDelayMs ?? 45_000)
  return () => {
    clearInterval(timer)
    clearTimeout(kick)
  }
}
