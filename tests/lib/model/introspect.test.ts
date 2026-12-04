import { describe, it, expect } from "vitest"
import {
  buildToolPolicy,
  probeCapabilities,
  type ProbeOptions,
} from "@/lib/model/introspect"

describe("buildToolPolicy", () => {
  it("放行规则条恒在;无 liveTools 时 gated 仅兜底规则条", () => {
    const p = buildToolPolicy()
    expect(p.allowlist[0]).toContain("mcp__plugin_cs_cs__kb_search")
    expect(p.allowlist[0]).toContain("mcp__plugin_packyapi_packyapi__packy")
    expect(p.allowlist[0]).toContain("Skill") // 规则条含 TOOL_ALLOWLIST 内容
    expect(p.gated).toHaveLength(1)
    expect(p.gated[0].tool).toContain("其余一切工具")
  })

  it("liveTools 经 isToolAllowed 分区:显式 MCP/Skill 进 allowlist,其余进 gated", () => {
    const p = buildToolPolicy([
      "mcp__plugin_cs_cs__kb_search",
      "Skill",
      "Bash",
      "WebSearch",
    ])
    expect(p.allowlist).toContain("mcp__plugin_cs_cs__kb_search")
    expect(p.allowlist).toContain("Skill")
    const gatedTools = p.gated.map((g) => g.tool)
    expect(gatedTools).toContain("Bash")
    expect(gatedTools).toContain("WebSearch")
    expect(gatedTools).not.toContain("mcp__plugin_cs_cs__kb_search")
    // 末条恒为允许制兜底
    expect(gatedTools[gatedTools.length - 1]).toContain("其余一切工具")
  })
})

import type { AppConfig } from "@/lib/core/config-store"

type QueryFn = NonNullable<ProbeOptions["queryFn"]>
type QueryParams = Parameters<QueryFn>[0]

const cfg: AppConfig = {
  onebotWsUrl: "ws://x:1",
  onebotAccessToken: "",
  botQQ: 1,
  extraAtQQs: [],
  adminSurface: { channel: "qq", chatId: "2" },
  enabledChats: [],
  telegramBotToken: "",
  qqbotAppId: "",
  qqbotAppSecret: "",
  qqbotC2cEnabled: false,
  qqbotBypassEnabled: false,
  proactiveEnabled: false,
  proactiveScanMs: 60000,
  proactiveSilenceMs: 180000,
  proactiveMaxPerScan: 2,
  handoffTimeoutMin: 30,
  dbPath: ":memory:",
  claudeConfigDir: "/tmp/cfgdir-test",
  reflectScanMs: 300000,
  reflectLookbackMs: 7200000,
  reflectSettleMs: 600000,
  reflectWindowMax: 60,
  reflectPromoteMs: 86_400_000,
  reflectPromoteMinEntries: 1,
  reflectPromoteMaxPerRun: 5,
  reflectNotifyAdmin: true,
  resumeTtlMs: 300000,
  kbPrefetchEnabled: true,
  kbPrefetchTopK: 5,
  kbPrefetchMaxDistance: 1.0,
  supportUrl: "https://www.packyapi.ai",
  ackEnabled: true,
  conciseReply: true,
  maxReplyChars: 900,
  topicScanMs: 300000,
  topicSettleMs: 60000,
  topicWindowMax: 50,
  topicPromptMax: 40,
  usageBudgetUsd: 0,
  groupPolicies: {},
}

// 构造带控制方法的 fake Query(async generator + 控制方法)
function fakeQuery(over: Record<string, unknown> = {}) {
  const gen = (async function* () {
    /* 探针不产出消息 */
  })()
  return Object.assign(gen, {
    reloadPlugins: async () => ({
      plugins: [
        { name: "packyapi", path: "/abs/plugins/packyapi", source: "local" },
      ],
      mcpServers: [],
      agents: [],
      commands: [],
      error_count: 0,
    }),
    reloadSkills: async () => ({
      skills: [{ name: "packyapi", description: "查价", argumentHint: "" }],
    }),
    mcpServerStatus: async () => [
      {
        name: "cs",
        status: "connected",
        serverInfo: { name: "cs", version: "1.0.0" },
        tools: [
          {
            name: "kb_search",
            description: "检索知识库",
            annotations: { readOnly: true },
          },
        ],
      },
    ],
    interrupt: async () => {},
    ...over,
  })
}

const captured: { options?: QueryParams["options"] } = {}

function opts(over: Partial<ProbeOptions> = {}): ProbeOptions {
  return {
    queryFn: ((params: QueryParams) => {
      captured.options = params.options
      return fakeQuery()
    }) as unknown as QueryFn,
    refresh: true,
    now: () => 1000,
    ...over,
  }
}

describe("probeCapabilities", () => {
  it("探针使用局部 env 快照,不污染调用进程", async () => {
    const previousConfigDir = process.env.CLAUDE_CONFIG_DIR
    const previousDbPath = process.env.DB_PATH
    process.env.CLAUDE_CONFIG_DIR = "/caller/config"
    process.env.DB_PATH = "/caller/database.sqlite"
    let probeOptions: QueryParams["options"] | undefined
    try {
      await probeCapabilities(
        {
          ...cfg,
          claudeConfigDir: "/probe/config",
          dbPath: ":memory:",
        },
        {
          refresh: true,
          now: () => 3000,
          queryFn: ((params: QueryParams) => {
            probeOptions = params.options
            return fakeQuery()
          }) as unknown as QueryFn,
        }
      )
      expect(probeOptions?.env).toMatchObject({
        CLAUDE_CONFIG_DIR: "/probe/config",
        DB_PATH: ":memory:",
      })
      expect(process.env.CLAUDE_CONFIG_DIR).toBe("/caller/config")
      expect(process.env.DB_PATH).toBe("/caller/database.sqlite")
    } finally {
      if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
      if (previousDbPath === undefined) delete process.env.DB_PATH
      else process.env.DB_PATH = previousDbPath
    }
  })

  it("归一化 plugins/skills/mcp + 叠加门控", async () => {
    const caps = await probeCapabilities(cfg, opts())
    expect(caps.plugins[0]).toMatchObject({
      name: "packyapi",
      path: "/abs/plugins/packyapi",
      source: "local",
    })
    expect(caps.skills[0]).toMatchObject({
      name: "packyapi",
      description: "查价",
    })
    expect(caps.mcpServers[0]).toMatchObject({
      name: "cs",
      status: "connected",
      version: "1.0.0",
    })
    expect(caps.mcpServers[0].tools[0]).toMatchObject({
      name: "kb_search",
      readOnly: true,
    })
    expect(caps.toolPolicy.allowlist[0]).toContain("Skill") // 规则条含 TOOL_ALLOWLIST 内容
    expect(caps.probedAt).toBe(1000)
  })

  it("探针结束后 abort 被触发", async () => {
    await probeCapabilities(cfg, opts())
    expect(captured.options?.abortController?.signal.aborted).toBe(true)
  })

  it("单控制方法 rejected → 该区空,其余保留", async () => {
    const caps = await probeCapabilities(
      cfg,
      opts({
        queryFn: (() =>
          fakeQuery({
            reloadSkills: async () => {
              throw new Error("boom")
            },
          })) as unknown as QueryFn,
      })
    )
    expect(caps.skills).toEqual([])
    expect(caps.plugins.length).toBe(1)
  })
})

describe("probeCapabilities MCP 动态发现", () => {
  it("cs 由 mcpServerStatus 动态上报(不再静态补入),含 kb_search(只读)", async () => {
    const caps = await probeCapabilities(cfg, {
      queryFn: (() => fakeQuery()) as unknown as QueryFn, // fakeQuery 默认 mcpServerStatus 报 cs
      refresh: true,
      now: () => 2000,
    })
    const cs = caps.mcpServers.find((m) => m.name === "cs")
    expect(cs).toBeTruthy()
    expect(cs!.tools.find((t) => t.name === "kb_search")!.readOnly).toBe(true)
    expect(caps.mcpServers.filter((m) => m.name === "cs").length).toBe(1)
  })

  it("SDK 未报任何 MCP → mcpServers 为空(无静态补入)", async () => {
    const caps = await probeCapabilities(cfg, {
      queryFn: (() =>
        fakeQuery({ mcpServerStatus: async () => [] })) as unknown as QueryFn,
      refresh: true,
      now: () => 2000,
    })
    expect(caps.mcpServers).toEqual([])
  })
})

describe("probeCapabilities 缓存", () => {
  it("TTL 内二次调用不重启 query;refresh=true 绕过;TTL 过期重探", async () => {
    let calls = 0
    let t = 1000
    const mk = (refresh: boolean): ProbeOptions => ({
      queryFn: (() => {
        calls++
        return fakeQuery()
      }) as unknown as QueryFn,
      refresh,
      now: () => t,
    })
    await probeCapabilities(cfg, mk(true)) // seed cache at t=1000 (bypass any prior)
    calls = 0 // reset counter after seeding
    await probeCapabilities(cfg, mk(false)) // TTL 内命中缓存 → 不新增
    expect(calls).toBe(0)
    await probeCapabilities(cfg, mk(true)) // refresh 绕过 → +1
    expect(calls).toBe(1)
    t += 61_000 // 超 TTL
    await probeCapabilities(cfg, mk(false)) // 过期重探 → +1
    expect(calls).toBe(2)
  })
})

describe("probeCapabilities 零 token", () => {
  it("探针用流式空输入(async iterable),不发字符串 prompt —— 防误触发模型回合", async () => {
    let capturedPrompt: unknown
    await probeCapabilities(cfg, {
      queryFn: ((params: QueryParams) => {
        capturedPrompt = params.prompt
        return fakeQuery()
      }) as unknown as QueryFn,
      refresh: true,
      now: () => 1,
    })
    expect(typeof capturedPrompt).not.toBe("string")
    expect(
      typeof (capturedPrompt as { [Symbol.asyncIterator]?: unknown } | null)?.[
        Symbol.asyncIterator
      ]
    ).toBe("function")
  })
})
