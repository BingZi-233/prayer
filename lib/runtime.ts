import { bus, emitErrorSafely } from "./core/bus"
import { logger } from "./core/logger"
import { liveHub } from "./core/live/hub"
import { getOverview } from "./core/overview"
import type { AppConfig } from "./core/config-store"
import type { Repo } from "./core/db/repo"
import type { Agent } from "./conversation/agent"
import type { AssembleDeps } from "./conversation/assemble"
import { bindUsagePersistence } from "./model/stats/usage"
import { bindToolStatsPersistence } from "./model/stats/tool"
import { getUsageView } from "./model/stats/usage-view"
import { mcpChildEnv } from "./model/sdk-env"
import {
  CHANNEL_IDS,
  type Channel,
  type ChannelId,
  type ChannelStatus,
} from "./core/chat/types"
import { CHANNEL_META, isChannelStartable } from "./core/chat/channel-meta"
import { ChannelRegistry } from "./channels/registry"
import { createChannels, type ChannelFactoryContext } from "./channels/factory"
import { resolveRuntimeChatConfig } from "./core/chat/enabled-chats"
import { makeSerialQueue } from "./core/concurrency"
import {
  mapAgentDeps,
  mapAssembleDeps,
  resolveRuntimeBrand,
} from "./runtime/config-mapping"
import {
  buildRuntimeReadiness,
  buildRuntimeStatus,
  type RuntimeReadiness,
  type RuntimeState,
  type RuntimeStatus,
} from "./runtime/status"

export type { RuntimeReadiness, RuntimeState, RuntimeStatus }
export { runtimeFailureMessage } from "./runtime/status"

// 管理 API 的配置、插件和重启操作共用一条进程内队列。放到 globalThis，
// 让 Next 的分路由 server bundle 也不会各自持有一把锁；RuntimeManager
// 另外保留实例级生命周期队列，覆盖非 HTTP 调用者。
const mutationState = (() => {
  const root = globalThis as typeof globalThis & {
    __prayerRuntimeMutation?: { queue: Promise<void> }
  }
  return (root.__prayerRuntimeMutation ??= { queue: Promise.resolve() })
})()
const serializeMutation = makeSerialQueue(mutationState)
export function serializeRuntimeMutation<T>(fn: () => Promise<T>): Promise<T> {
  return serializeMutation(fn)
}

export interface RuntimeBuilders {
  openDb: (path: string) => unknown
  makeRepo: (db: unknown) => Repo
  makeAgent: (cfg: AppConfig, repo: Repo) => Agent
  assemble: (args: AssembleDeps) => () => void
  /**
   * 测试注入：按通道覆盖默认工厂。
   * 无凭证时 factory 不会调用（与 credentialConfigured 同门禁）。
   */
  channelOverrides?: ChannelFactoryContext["overrides"]
}

async function defaultBuilders(): Promise<RuntimeBuilders> {
  const { sharedDb } = await import("./core/db/shared")
  const { Repo } = await import("./core/db/repo")
  const { Agent } = await import("./conversation/agent")
  const { makeKbPrefetch } = await import("./knowledge/kb-prefetch")
  // 本地嵌入模型是 native 依赖,只在 Node runtime 动态加载,别提到模块顶层
  const { embed } = await import("./model/embed")
  const { assemble } = await import("./conversation/assemble")
  return {
    // 复用 API 路由的进程级共享连接:reconfigure 不关它,in-flight 的
    // 异步 scanOnce(await agent.run 期间)不会撞到 "database connection is not open"
    openDb: (p) => sharedDb(p),
    makeRepo: (db) => new Repo(db as never),
    makeAgent: (cfg, repo) =>
      new Agent(
        mapAgentDeps(cfg, {
          // 预检索注入:每轮先给候选片段,避免 resume 长会话凭记忆跳过检索
          // (实测覆盖率曾掉到 11%~70%)。候选不是最终依据,易变业务数据仍须调对应工具;
          // 关掉则退回纯知识库 / 业务工具路径。
          kbPrefetch: cfg.kbPrefetchEnabled
            ? makeKbPrefetch({
                repo,
                embed,
                topK: cfg.kbPrefetchTopK,
                maxDistance: cfg.kbPrefetchMaxDistance,
                // 去重记忆与会话续接窗口对齐:超窗后会开新对话,片段不再在 context 里
                memoTtlMs: cfg.resumeTtlMs,
              })
            : undefined,
        })
      ),
    // 不显式传 pluginPaths:业务插件及其 MCP server 唯一由 CLAUDE_CONFIG_DIR/settings.json
    // 的 enabledPlugins(settingSources:["user"])加载,避免与显式 plugins 双加载/冲突。
    // web 插件管理器通过 claude plugin CLI 管理 enabledPlugins + cache。
    // 知识库检索由 cs 插件的 MCP server 承载,其子进程经 env DB_PATH(见 start)打开 DB。
    assemble,
    // 通道构造走 createChannels 默认工厂表；测试通过 channelOverrides 覆盖
  }
}

export class RuntimeManager {
  private state: RuntimeState = "stopped"
  private lastError?: string
  private bootedAt?: number
  private repo?: Repo
  private registry?: ChannelRegistry
  private requiredChannels: ChannelId[] = []
  // 启动失败后保留一份不含凭据的拓扑快照；teardown 会卸载 registry，但
  // /health/ready 与管理页仍需知道是哪条必要通道导致 not ready。
  private failureChannels: ChannelStatus[] = []
  private failureRequiredChannels: ChannelId[] = []
  private teardown?: () => void
  private unbindUsage?: () => void
  private unbindToolStats?: () => void
  // 每个 manager 仍保留实例级队列，保护测试/多实例调用者；管理 API 另用
  // serializeRuntimeMutation 包住配置和插件文件 mutation 的完整事务。
  private serialize = makeSerialQueue()

  getStatus(): RuntimeStatus {
    const channels = this.registry?.status() ?? this.failureChannels
    return buildRuntimeStatus({
      state: this.state,
      channels,
      requiredChannels: this.requiredChannels,
      failureRequiredChannels: this.failureRequiredChannels,
      sessionCount: this.repo ? this.repo.countSessions() : 0,
      handoffQueue: this.repo ? this.repo.countHumanSessions() : 0,
      lastError: this.lastError,
      bootedAt: this.bootedAt,
    })
  }

  getReadiness(): RuntimeReadiness {
    const channels = this.registry?.status() ?? this.failureChannels
    return buildRuntimeReadiness({
      state: this.state,
      channels,
      requiredChannels: this.requiredChannels,
      failureRequiredChannels: this.failureRequiredChannels,
      lastError: this.lastError,
    })
  }

  getChannel(id: ChannelId): Channel | undefined {
    return this.registry?.get(id)
  }

  async getGroups(
    channel: ChannelId
  ): Promise<{ id: string; name: string }[] | undefined> {
    return this.registry?.get(channel)?.listChats?.()
  }

  async getGroupMembers(
    channel: ChannelId,
    chatId: string
  ): Promise<unknown[] | undefined> {
    return this.registry?.get(channel)?.listMembers?.(chatId)
  }

  async start(cfg: AppConfig, builders: RuntimeBuilders): Promise<void> {
    return this.serialize(() => this.startUnlocked(cfg, builders))
  }

  /** 运行状态/通道连接变化:通知后台刷新状态卡片与概览。 */
  private notifyLive(): void {
    liveHub.notify("status", "overview")
  }

  private async startUnlocked(
    cfg: AppConfig,
    builders: RuntimeBuilders
  ): Promise<void> {
    if (this.state !== "stopped") await this.stopUnlocked()
    this.state = "starting"
    this.lastError = undefined
    this.failureChannels = []
    this.failureRequiredChannels = []
    this.notifyLive()
    try {
      // 绝对化:CLI 子进程可能以不同 cwd 解析相对路径,绝对路径确保稳定命中配置目录
      const childEnv = mcpChildEnv(cfg)
      process.env.CLAUDE_CONFIG_DIR = childEnv.CLAUDE_CONFIG_DIR
      // DB_PATH 供 cs 插件 MCP 子进程(plugins/cs/scripts/cs-mcp.ts)继承打开知识库(只读)
      process.env.DB_PATH = childEnv.DB_PATH
      const db = builders.openDb(cfg.dbPath)
      const repo = builders.makeRepo(db)
      const agent = builders.makeAgent(cfg, repo)
      const { enabledChats, adminSurface } = resolveRuntimeChatConfig(cfg)
      const requiredChannels = new Set<ChannelId>(
        enabledChats
          .map((chat) => chat.channel)
          .filter((ch) => CHANNEL_META[ch].channelEnabled(cfg))
      )
      if (
        adminSurface &&
        CHANNEL_META[adminSurface.channel].channelEnabled(cfg)
      ) {
        requiredChannels.add(adminSurface.channel)
      }
      for (const id of CHANNEL_IDS) {
        if (isChannelStartable(id, cfg)) requiredChannels.add(id)
      }
      this.requiredChannels = [...requiredChannels]

      this.unbindUsage = bindUsagePersistence(repo, {
        budgetUsd: cfg.usageBudgetUsd,
        onBudgetExceeded: (day, cost) => {
          if (adminSurface) {
            bus.emit("action.send", {
              channel: adminSurface.channel,
              chatId: adminSurface.chatId,
              text: `【用量告警】${day} 累计约 $${cost.toFixed(4)},已超过预算 $${cfg.usageBudgetUsd}`,
            })
          }
        },
      })
      this.unbindToolStats = bindToolStatsPersistence(repo)

      // 空 registry 先挂上：assemble 闭包引用 isBypassEnabled；
      // register 在 assemble 之后同步完成，poller 首轮 tick 前通道已就绪。
      const registry = new ChannelRegistry({ outbox: repo.outbox })
      this.registry = registry

      const brand = resolveRuntimeBrand(cfg)
      this.teardown = builders.assemble(
        mapAssembleDeps(cfg, {
          repo,
          agent,
          enabledChats,
          adminSurface,
          isBypassEnabled: (channel, chatId) =>
            registry.isBypassEnabled(channel, chatId),
          brand,
        })
      )

      // 表驱动注册：默认工厂 + 测试 overrides
      const onStatus = Object.fromEntries(
        CHANNEL_IDS.map((id) => [id, () => this.notifyLive()])
      ) as ChannelFactoryContext["onStatus"]
      const channels = createChannels({
        cfg,
        repo,
        onStatus,
        overrides: builders.channelOverrides,
      })
      for (const ch of channels) {
        registry.register(ch)
        requiredChannels.add(ch.id)
      }
      this.requiredChannels = [...requiredChannels]

      const registered = new Set(channels.map((channel) => channel.id))
      const missing = [...requiredChannels].filter((id) => !registered.has(id))

      const startResults = await registry.startAll()

      this.repo = repo
      this.bootedAt = Date.now()
      const failures = startResults
        .map((result, index) =>
          result.status === "rejected"
            ? { id: channels[index]!.id, reason: result.reason }
            : undefined
        )
        .filter(
          (failure): failure is { id: ChannelId; reason: unknown } =>
            failure !== undefined
        )
      const unavailable = [
        ...missing.map((id) => ({
          id,
          message: `${id}: channel not registered (missing credentials or adapter)`,
        })),
        ...failures.map(({ id, reason }) => ({
          id,
          message: `${id}: ${
            reason instanceof Error ? reason.message : String(reason)
          }`,
        })),
      ]
      if (unavailable.length > 0) {
        this.lastError = unavailable.map(({ message }) => message).join("; ")
        this.state = "degraded"
        logger.log("warn", `[runtime] started degraded: ${this.lastError}`)
      } else {
        this.state = "running"
        logger.log("info", "[runtime] started")
      }
    } catch (err) {
      this.failureRequiredChannels = [...this.requiredChannels]
      try {
        this.failureChannels = this.registry?.status() ?? []
      } catch {
        this.failureChannels = []
      }
      // 先发布错误，再拆卸 assemble 的订阅；否则 resolution-recorder 等
      // 统一观测器会随 teardown 一起解绑，启动失败就从指标中消失。
      emitErrorSafely({
        scope: "runtime.start",
        err,
        userVisible: false,
      })
      // 回收可能已半装配的资源(定时器/监听器/DB 连接),避免失败 start 泄漏
      await this.teardownAll()
      this.state = "error"
      this.lastError = err instanceof Error ? err.message : String(err)
      logger.log("error", `[runtime] start failed: ${this.lastError}`)
    } finally {
      this.notifyLive()
    }
  }

  /** 卸载管线拥有的所有资源:teardown(监听器+定时器)、通道 registry。
   *  DB 连接由 sharedDb 进程级缓存持有,不在此关闭:否则会切断 API 路由
   *  与仍在 await agent.run 的 in-flight scanOnce,触发 "database connection is not open"。 */
  private async teardownAll(): Promise<void> {
    try {
      this.unbindUsage?.()
    } catch {
      /* ignore */
    }
    try {
      this.unbindToolStats?.()
    } catch {
      /* ignore */
    }
    try {
      this.teardown?.()
    } catch (e) {
      logger.log(
        "warn",
        `[runtime] teardown error: ${e instanceof Error ? e.message : String(e)}`
      )
    }
    try {
      await this.registry?.stopAll()
    } catch {
      /* ignore */
    }
    // 兜底诊断:正常路径应已由 assemble disposer + channel.stop 卸掉监听器。
    // 不调用 bus.removeAllListeners()：总线是进程级 singleton，强制清空会
    // 误删插件/测试/其它应用组件的监听器；泄漏只记录，交给后续修复。
    const leftover = bus
      .eventNames()
      .reduce((n, name) => n + bus.listenerCount(name), 0)
    if (leftover > 0) {
      logger.log(
        "warn",
        `[runtime] ${leftover} bus listener(s) remain after dispose; external listeners preserved`
      )
    }
    this.teardown = undefined
    this.unbindUsage = undefined
    this.unbindToolStats = undefined
    this.registry = undefined
    this.requiredChannels = []
    this.repo = undefined
  }

  private async stopUnlocked(): Promise<void> {
    await this.teardownAll()
    this.failureChannels = []
    this.failureRequiredChannels = []
    this.state = "stopped"
    this.notifyLive()
    logger.log("info", "[runtime] stopped")
  }

  async stop(): Promise<void> {
    return this.serialize(() => this.stopUnlocked())
  }

  async reconfigure(cfg: AppConfig, builders: RuntimeBuilders): Promise<void> {
    return this.serialize(async () => {
      await this.stopUnlocked()
      await this.startUnlocked(cfg, builders)
    })
  }
}

const g = globalThis as unknown as { __runtimeMgr?: RuntimeManager }
export function getRuntime(): RuntimeManager {
  return g.__runtimeMgr ?? (g.__runtimeMgr = new RuntimeManager())
}

/**
 * 把 status/overview/usage 快照注入 liveHub。
 * hub 不能 import runtime/model/DB,由 instrumentation 在组合根调用。
 * getAppContext 未就绪时 overview/usage provider 抛错,hub 降级为 invalidate。
 */
export function bindLiveSnapshotProviders(): void {
  liveHub.registerProvider("status", () => getRuntime().getStatus())
  liveHub.registerProvider("overview", () => getOverview())
  liveHub.registerProvider("usage", () => getUsageView())
}

export { defaultBuilders }
