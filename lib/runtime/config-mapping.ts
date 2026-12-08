import type { AppConfig } from "../core/config-store"
import type { Repo } from "../core/db/repo"
import type { Agent, AgentDeps } from "../conversation/agent"
import type { AssembleDeps } from "../conversation/assemble"
import type { ChannelId } from "../core/chat/types"
import type { ChatRef } from "../core/chat/enabled-chats"
import { resolveBrand, type BrandProfile } from "../core/brand"
import type { KbPrefetch } from "../knowledge/kb-prefetch"

export function resolveRuntimeBrand(
  cfg: Pick<AppConfig, "brandName" | "brandDescription">
): BrandProfile {
  return resolveBrand({
    name: cfg.brandName,
    description: cfg.brandDescription,
  })
}

/**
 * cfg → AgentDeps。kbPrefetch 由调用方构造（依赖 repo/embed，不是纯配置）。
 * 未传入 brand 时在此解析；与 mapAssembleDeps 无法共享同一次调用，
 * 因为 makeAgent 是 builder 回调、签名不能改。
 */
export function mapAgentDeps(
  cfg: AppConfig,
  extras: { kbPrefetch?: KbPrefetch; brand?: BrandProfile } = {}
): AgentDeps {
  return {
    // 支持链接注入 system prompt,办不了事务时引导
    systemPrompt: "",
    brand: extras.brand ?? resolveRuntimeBrand(cfg),
    supportUrl: cfg.supportUrl,
    concise: cfg.conciseReply,
    kbPrefetch: extras.kbPrefetch,
    maxTurns: cfg.sdkMaxTurns,
    timeoutMs: cfg.sdkTimeoutMs,
    maxBudgetUsd: cfg.sdkMaxBudgetUsd,
    mcpAllowlist: cfg.mcpAllowlist,
    builtinTools: cfg.sdkBuiltinTools,
  }
}

export interface AssembleRuntimeParts {
  repo: Repo
  agent: Agent
  enabledChats: ChatRef[]
  adminSurface: ChatRef | null
  isBypassEnabled: (channel: ChannelId, chatId: string) => boolean
  brand?: BrandProfile
}

/** cfg → AssembleDeps。会话白名单 / agent / 旁路查询由 Runtime 先算好再传入。 */
export function mapAssembleDeps(
  cfg: AppConfig,
  parts: AssembleRuntimeParts
): AssembleDeps {
  return {
    repo: parts.repo,
    botQQ: cfg.botQQ,
    extraAtQQs: cfg.extraAtQQs,
    enabledChats: parts.enabledChats,
    adminSurface: parts.adminSurface,
    qqbotC2cEnabled: !!cfg.qqbotC2cEnabled,
    isBypassEnabled: parts.isBypassEnabled,
    agent: parts.agent,
    reflectScanMs: cfg.reflectScanMs,
    reflectLookbackMs: cfg.reflectLookbackMs,
    reflectSettleMs: cfg.reflectSettleMs,
    reflectWindowMax: cfg.reflectWindowMax,
    reflectPromoteMs: cfg.reflectPromoteMs,
    reflectPromoteMinEntries: cfg.reflectPromoteMinEntries,
    reflectPromoteMaxPerRun: cfg.reflectPromoteMaxPerRun,
    reflectNotifyAdmin: cfg.reflectNotifyAdmin,
    resumeTtlMs: cfg.resumeTtlMs,
    proactiveEnabled: cfg.proactiveEnabled,
    proactiveScanMs: cfg.proactiveScanMs,
    proactiveSilenceMs: cfg.proactiveSilenceMs,
    proactiveMaxPerScan: cfg.proactiveMaxPerScan,
    proactiveCandidateBudget: cfg.proactiveCandidateBudget,
    handoffTimeoutMin: cfg.handoffTimeoutMin,
    brand: parts.brand ?? resolveRuntimeBrand(cfg),
    supportUrl: cfg.supportUrl,
    ackEnabled: cfg.ackEnabled,
    maxReplyChars: cfg.maxReplyChars,
    topicScanMs: cfg.topicScanMs,
    topicSettleMs: cfg.topicSettleMs,
    topicWindowMax: cfg.topicWindowMax,
    topicPromptMax: cfg.topicPromptMax,
    groupPolicies: cfg.groupPolicies,
  }
}
