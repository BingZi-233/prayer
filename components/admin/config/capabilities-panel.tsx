"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import {
  RotateCw,
  Boxes,
  Puzzle,
  Plug,
  ShieldCheck,
  ShieldAlert,
  Check,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import { SectionCard } from "@/components/admin/section-card"
import { ItemCard } from "@/components/admin/item-card"
import { EmptyState, ErrorState } from "@/components/admin/data-state"
import { Notice } from "@/components/admin/notice"
import { RelativeTime } from "@/components/relative-time"
import { fetchApi } from "@/lib/core/http-client"
import type { AppConfig } from "@/lib/core/config/schema"
import {
  SDK_BUILTIN_TOOLS,
  SDK_BUILTIN_TOOL_META,
  type SdkBuiltinTool,
} from "@/lib/core/config/sdk-settings"

interface Tool {
  name: string
  description?: string
  readOnly?: boolean
}
interface McpServer {
  name: string
  status: string
  version?: string
  error?: string
  scope?: string
  tools: Tool[]
}
interface Skill {
  name: string
  description: string
  argumentHint?: string
}
interface Plugin {
  name: string
  path: string
  source?: string
}
interface ToolPolicy {
  allowlist: string[]
  gated: { tool: string; constraint: string }[]
}
interface Capabilities {
  plugins: Plugin[]
  skills: Skill[]
  mcpServers: McpServer[]
  toolPolicy: ToolPolicy
  probedAt: number
}

function mcpVariant(s: string): "default" | "secondary" | "destructive" {
  if (s === "connected") return "default"
  if (s === "failed") return "destructive"
  return "secondary"
}

export function CapabilitiesPanel({
  mcpAllowlist,
  sdkBuiltinTools,
  onConfigUpdated,
}: {
  /** 来自配置页时直接传入，避免重复请求；独立页访问时自动拉取。 */
  mcpAllowlist?: string[]
  sdkBuiltinTools?: SdkBuiltinTool[]
  onConfigUpdated?: () => void
}) {
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [localAllowlist, setLocalAllowlist] = useState<string[]>([])
  const [localBuiltinTools, setLocalBuiltinTools] = useState<SdkBuiltinTool[]>(
    []
  )
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [savingTool, setSavingTool] = useState<string | null>(null)

  const effectiveAllowlist = mcpAllowlist ?? localAllowlist
  const effectiveBuiltinTools = sdkBuiltinTools ?? localBuiltinTools

  const fetchCapabilities = useCallback(
    async (refresh = false) => {
      const needConfig =
        mcpAllowlist === undefined || sdkBuiltinTools === undefined
      const [capRes, cfgRes] = await Promise.all([
        fetchApi<Capabilities>(
          `/api/capabilities${refresh ? "?refresh=1" : ""}`,
          { timeoutMs: 60_000 }
        ),
        needConfig ? fetchApi<AppConfig>("/api/config") : Promise.resolve(null),
      ])
      if (capRes.ok) {
        setCaps(capRes.data)
        setErr(null)
        if (refresh) toast.success("能力探测已刷新")
      } else {
        setErr(capRes.error)
        if (refresh) toast.error(capRes.error)
      }
      if (cfgRes && cfgRes.ok) {
        if (mcpAllowlist === undefined) {
          setLocalAllowlist(cfgRes.data.mcpAllowlist ?? [])
        }
        if (sdkBuiltinTools === undefined) {
          setLocalBuiltinTools(cfgRes.data.sdkBuiltinTools ?? [])
        }
      }
    },
    [mcpAllowlist, sdkBuiltinTools]
  )

  const load = useCallback(
    async (refresh = false) => {
      setBusy(true)
      try {
        await fetchCapabilities(refresh)
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [fetchCapabilities]
  )

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        await fetchCapabilities(false)
      } catch (e) {
        if (active) setErr(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      active = false
    }
  }, [fetchCapabilities])

  async function toggleMcpTool(toolName: string, allow: boolean) {
    setSavingTool(toolName)
    const next = allow
      ? [...new Set([...effectiveAllowlist, toolName])]
      : effectiveAllowlist.filter((item) => item !== toolName)
    try {
      const res = await fetchApi<AppConfig>("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mcpAllowlist: next }),
      })
      if (!res.ok) {
        toast.error(`更新白名单失败：${res.error}`)
        return
      }
      const saved = res.data.mcpAllowlist ?? next
      setLocalAllowlist(saved)
      onConfigUpdated?.()
      toast.success(allow ? `已放行 ${toolName}` : `已移出白名单 ${toolName}`)
      await load(true)
    } finally {
      setSavingTool(null)
    }
  }

  async function toggleBuiltinTool(tool: SdkBuiltinTool, enabled: boolean) {
    setSavingTool(tool)
    const next = enabled
      ? [...new Set([...effectiveBuiltinTools, tool])]
      : effectiveBuiltinTools.filter((item) => item !== tool)
    try {
      const res = await fetchApi<AppConfig>("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sdkBuiltinTools: next }),
      })
      if (!res.ok) {
        toast.error(`更新内置工具失败：${res.error}`)
        return
      }
      const saved = res.data.sdkBuiltinTools ?? next
      setLocalBuiltinTools(saved)
      onConfigUpdated?.()
      toast.success(
        enabled ? `已启用内置工具 ${tool}` : `已禁用内置工具 ${tool}`
      )
      await load(true)
    } finally {
      setSavingTool(null)
    }
  }

  const allowedLiveTools = caps
    ? caps.toolPolicy.allowlist.filter((item) => !item.startsWith("规则:"))
    : []
  const gatedLiveTools = caps
    ? caps.toolPolicy.gated.filter((g) => g.tool.startsWith("mcp__"))
    : []
  const configAllowSet = new Set(effectiveAllowlist)
  const connectedMcpCount = caps
    ? caps.mcpServers.filter((m) => m.status === "connected").length
    : 0

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {caps ? (
            <>
              <span>
                插件{" "}
                <strong className="text-foreground">
                  {caps.plugins.length}
                </strong>
              </span>
              <span>·</span>
              <span>
                技能{" "}
                <strong className="text-foreground">
                  {caps.skills.length}
                </strong>
              </span>
              <span>·</span>
              <span>
                MCP{" "}
                <strong className="text-foreground">
                  {connectedMcpCount}/{caps.mcpServers.length}
                </strong>{" "}
                已连接
              </span>
              <span>·</span>
              <span>
                放行工具{" "}
                <strong className="text-foreground">
                  {allowedLiveTools.length}
                </strong>
              </span>
              {caps.probedAt > 0 && (
                <>
                  <span>·</span>
                  <span>
                    最近探测 <RelativeTime ts={caps.probedAt} />
                  </span>
                </>
              )}
            </>
          ) : (
            <span>正在探测运行时插件、技能与 MCP 服务…</span>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void load(true)}
          disabled={busy}
        >
          {busy ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RotateCw data-icon="inline-start" />
          )}
          {busy ? "探测中…" : "刷新探测"}
        </Button>
      </div>

      {err && !caps && (
        <ErrorState
          title="探测失败"
          description={err}
          onRetry={() => void load(true)}
        />
      )}

      {err && caps && (
        <Notice
          variant="warning"
          title="刷新探测失败"
          description={`${err}（下方保留上次成功探测的数据）`}
        />
      )}

      {!caps && !err && (
        <SectionCard title="正在探测运行时能力">
          <div className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
            <Spinner />
            <span>
              正在启动只读探针并等待 MCP Server 握手（零 Token，可能需要数秒）…
            </span>
          </div>
        </SectionCard>
      )}

      {caps && (
        <>
          <SectionCard
            title="MCP 服务与工具放行门控"
            description="只有进入白名单的 MCP 工具和 Skill 可被模型调用；Bash、Read、WebSearch、WebFetch 等宿主内置工具始终拒绝。"
            contentClassName="flex flex-col gap-4"
          >
            {caps.mcpServers.length === 0 ? (
              <EmptyState
                icon={Plug}
                title="无 MCP Server"
                description="尚未检测到已注册的 MCP 服务。"
              />
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {caps.mcpServers.map((m) => (
                  <ItemCard
                    key={m.name}
                    meta={
                      <>
                        <span className="font-mono text-xs font-medium text-foreground">
                          {m.name}
                        </span>
                        <Badge variant={mcpVariant(m.status)}>{m.status}</Badge>
                        {m.version && (
                          <span className="text-xs text-muted-foreground">
                            v{m.version}
                          </span>
                        )}
                      </>
                    }
                  >
                    {m.error && (
                      <p className="mb-1 text-xs text-destructive">{m.error}</p>
                    )}
                    {m.tools.length === 0 ? (
                      <span className="text-xs text-muted-foreground">
                        未上报工具
                      </span>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {m.tools.map((t) => (
                          <li key={t.name} className="text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <code className="font-medium text-foreground">
                                {t.name}
                              </code>
                              {t.readOnly && (
                                <Badge variant="outline">只读</Badge>
                              )}
                            </div>
                            {t.description && (
                              <p className="mt-0.5 text-muted-foreground">
                                {t.description}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </ItemCard>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-2 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">已探测工具权限状态</span>
                <span className="text-xs text-muted-foreground">
                  可在此直接将新插件的 MCP 工具加入或移出白名单
                </span>
              </div>

              {allowedLiveTools.length === 0 && gatedLiveTools.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  暂未探测到完整限定名的 MCP 工具。
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {allowedLiveTools.map((tool) => {
                    const isConfigured = configAllowSet.has(tool)
                    const isSaving = savingTool === tool
                    return (
                      <div
                        key={tool}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <ShieldCheck className="size-3.5 shrink-0 text-primary" />
                          <code className="font-medium break-all">{tool}</code>
                          <Badge variant="secondary">
                            {isConfigured ? "配置白名单" : "内置/环境放行"}
                          </Badge>
                        </div>
                        {isConfigured && (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busy || isSaving}
                            onClick={() => void toggleMcpTool(tool, false)}
                          >
                            {isSaving ? (
                              <Spinner data-icon="inline-start" />
                            ) : (
                              <X data-icon="inline-start" />
                            )}
                            移出白名单
                          </Button>
                        )}
                      </div>
                    )
                  })}

                  {gatedLiveTools.map((g) => {
                    const isSaving = savingTool === g.tool
                    return (
                      <div
                        key={g.tool}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" />
                          <code className="font-medium break-all">
                            {g.tool}
                          </code>
                          <Badge variant="outline">已拦截 (deny)</Badge>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          disabled={busy || isSaving}
                          onClick={() => void toggleMcpTool(g.tool, true)}
                        >
                          {isSaving ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <Check data-icon="inline-start" />
                          )}
                          加入白名单
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </SectionCard>

          <SectionCard
            title="内置宿主工具（SDK Built-in Tools）"
            description="默认全部禁用以压缩上下文并提高缓存命中率；可按需在这里直接放行 WebSearch、WebFetch、Read 等工具，保存后立即热重载生效。"
            contentClassName="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {SDK_BUILTIN_TOOLS.map((tool) => {
              const meta = SDK_BUILTIN_TOOL_META[tool]
              const enabled = effectiveBuiltinTools.includes(tool)
              const isSaving = savingTool === tool
              return (
                <ItemCard
                  key={tool}
                  meta={
                    <div className="flex w-full items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <code className="text-xs font-semibold text-foreground">
                          {tool}
                        </code>
                        <Badge
                          variant={
                            meta.risk === "danger"
                              ? "destructive"
                              : meta.risk === "network"
                                ? "default"
                                : "secondary"
                          }
                        >
                          {meta.label}
                        </Badge>
                      </div>
                      <Switch
                        checked={enabled}
                        disabled={busy || isSaving}
                        aria-label={`${enabled ? "禁用" : "启用"}内置工具 ${tool}`}
                        onCheckedChange={(v) =>
                          void toggleBuiltinTool(tool, v === true)
                        }
                      />
                    </div>
                  }
                >
                  <p className="text-xs text-muted-foreground">
                    {meta.description}
                  </p>
                </ItemCard>
              )
            })}
          </SectionCard>

          <div className="grid items-start gap-4 xl:grid-cols-2">
            <SectionCard
              title={`技能（${caps.skills.length}）`}
              description="模型可通过 Skill 工具自动加载的指令集。"
              contentClassName="flex flex-col gap-3"
            >
              {caps.skills.length === 0 ? (
                <EmptyState
                  icon={Boxes}
                  title="无技能"
                  description="尚未注册任何技能。"
                />
              ) : (
                caps.skills.map((s) => (
                  <ItemCard
                    key={s.name}
                    meta={
                      <>
                        <span className="font-medium text-foreground">
                          {s.name}
                        </span>
                        {s.argumentHint && (
                          <Badge variant="outline">{s.argumentHint}</Badge>
                        )}
                      </>
                    }
                  >
                    <span className="text-xs text-muted-foreground">
                      {s.description}
                    </span>
                  </ItemCard>
                ))
              )}
            </SectionCard>

            <SectionCard
              title={`运行时已加载插件（${caps.plugins.length}）`}
              description="当前 SDK 会话实际挂载的插件目录。"
              contentClassName="flex flex-col gap-3"
            >
              {caps.plugins.length === 0 ? (
                <EmptyState
                  icon={Puzzle}
                  title="无已加载插件"
                  description="尚未加载任何插件。"
                />
              ) : (
                caps.plugins.map((p) => (
                  <ItemCard
                    key={p.name}
                    meta={
                      <>
                        <span className="font-medium text-foreground">
                          {p.name}
                        </span>
                        {p.source && (
                          <Badge variant="secondary">{p.source}</Badge>
                        )}
                      </>
                    }
                  >
                    <code className="text-xs break-all text-muted-foreground">
                      {p.path}
                    </code>
                  </ItemCard>
                ))
              )}
            </SectionCard>
          </div>
        </>
      )}
    </div>
  )
}
