import { describe, expect, it } from "vitest"
import { DEFAULT_BRAND } from "@/lib/core/brand"
import type { AppConfig } from "@/lib/core/config-store"
import {
  mapAgentDeps,
  mapAssembleDeps,
  resolveRuntimeBrand,
} from "@/lib/runtime/config-mapping"

const cfg = {
  brandName: "Acme",
  brandDescription: "Acme 客服平台",
  botQQ: 10001,
  extraAtQQs: [20002],
  supportUrl: "https://example.test/support",
  conciseReply: true,
  ackEnabled: false,
  maxReplyChars: 400,
  resumeTtlMs: 120_000,
  reflectScanMs: 1,
  reflectLookbackMs: 2,
  reflectSettleMs: 3,
  reflectWindowMax: 4,
  reflectPromoteMs: 5,
  reflectPromoteMinEntries: 6,
  reflectPromoteMaxPerRun: 7,
  reflectNotifyAdmin: false,
  proactiveEnabled: true,
  proactiveScanMs: 11,
  proactiveSilenceMs: 12,
  proactiveMaxPerScan: 3,
  proactiveCandidateBudget: 9,
  handoffTimeoutMin: 15,
  topicScanMs: 21,
  topicSettleMs: 22,
  topicWindowMax: 23,
  topicPromptMax: 24,
  groupPolicies: { "qq:1": { proactiveEnabled: false } },
  qqbotC2cEnabled: true,
} as unknown as AppConfig

describe("resolveRuntimeBrand", () => {
  it("用 brandName/brandDescription 解析品牌", () => {
    expect(resolveRuntimeBrand(cfg)).toEqual({
      name: "Acme",
      description: "Acme 客服平台",
    })
  })

  it("缺省品牌字段回退默认身份", () => {
    expect(resolveRuntimeBrand({} as AppConfig)).toEqual(DEFAULT_BRAND)
  })
})

describe("mapAgentDeps", () => {
  it("映射 systemPrompt / 品牌 / 支持链接 / 精简回复 / kbPrefetch", () => {
    const kbPrefetch = async () => ""
    expect(mapAgentDeps(cfg, { kbPrefetch })).toEqual({
      systemPrompt: "",
      brand: { name: "Acme", description: "Acme 客服平台" },
      supportUrl: "https://example.test/support",
      concise: true,
      kbPrefetch,
    })
  })

  it("传入 brand 时不再从 cfg 解析", () => {
    const brand = { name: "Other", description: "Other 平台" }
    expect(mapAgentDeps(cfg, { brand }).brand).toBe(brand)
  })
})

describe("mapAssembleDeps", () => {
  it("把 cfg 字段与运行时零件拼成 AssembleDeps", () => {
    const repo = { kind: "repo" } as never
    const agent = { kind: "agent" } as never
    const enabledChats = [{ channel: "qq" as const, chatId: "1" }]
    const adminSurface = { channel: "qq" as const, chatId: "2" }
    const isBypassEnabled = () => false
    const brand = resolveRuntimeBrand(cfg)
    const deps = mapAssembleDeps(cfg, {
      repo,
      agent,
      enabledChats,
      adminSurface,
      isBypassEnabled,
      brand,
    })
    expect(deps).toMatchObject({
      repo,
      agent,
      botQQ: 10001,
      extraAtQQs: [20002],
      enabledChats,
      adminSurface,
      isBypassEnabled,
      brand,
      supportUrl: "https://example.test/support",
      ackEnabled: false,
      maxReplyChars: 400,
      resumeTtlMs: 120_000,
      reflectScanMs: 1,
      reflectLookbackMs: 2,
      reflectSettleMs: 3,
      reflectWindowMax: 4,
      reflectPromoteMs: 5,
      reflectPromoteMinEntries: 6,
      reflectPromoteMaxPerRun: 7,
      reflectNotifyAdmin: false,
      proactiveEnabled: true,
      proactiveScanMs: 11,
      proactiveSilenceMs: 12,
      proactiveMaxPerScan: 3,
      proactiveCandidateBudget: 9,
      handoffTimeoutMin: 15,
      topicScanMs: 21,
      topicSettleMs: 22,
      topicWindowMax: 23,
      topicPromptMax: 24,
      groupPolicies: { "qq:1": { proactiveEnabled: false } },
      qqbotC2cEnabled: true,
    })
  })
})
