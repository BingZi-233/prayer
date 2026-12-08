"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import {
  Puzzle,
  Plus,
  RotateCw,
  Trash2,
  PackageCheck,
  Store,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { TableShell } from "@/components/admin/table-shell"
import { RowActions } from "@/components/admin/row-actions"
import {
  Select as BaseSelect,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SectionCard } from "@/components/admin/section-card"
import { ItemCard } from "@/components/admin/item-card"
import { DataState } from "@/components/admin/data-state"
import { Notice } from "@/components/admin/notice"
import { fetchApi, type ApiResponse } from "@/lib/core/http-client"

interface Plugin {
  id: string
  version: string
  scope: string
  enabled: boolean
  installPath: string
}

interface MarketplaceInfo {
  name: string
  source?: string
  repo?: string
  path?: string
}

interface LocalCatalogPlugin {
  name: string
  description?: string
  marketplace: string
  repoOrPath: string
}

interface MarketplacesPayload {
  marketplaces: MarketplaceInfo[]
  localCatalog: LocalCatalogPlugin[]
}

const EMPTY_FORM = {
  source: "github",
  repoOrPath: "",
  marketplaceName: "",
  pluginName: "",
}

export function PluginsPanel() {
  const [plugins, setPlugins] = useState<Plugin[]>([])
  const [marketplaces, setMarketplaces] = useState<MarketplaceInfo[]>([])
  const [localCatalog, setLocalCatalog] = useState<LocalCatalogPlugin[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [removingPlugin, setRemovingPlugin] = useState<Plugin | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)

  const load = useCallback(async () => {
    try {
      const [pluginsRes, mktRes] = await Promise.all([
        fetchApi<Plugin[]>("/api/plugins"),
        fetchApi<MarketplacesPayload>("/api/plugins/marketplaces"),
      ])
      if (pluginsRes.ok) {
        setPlugins(pluginsRes.data)
        setErr(null)
      } else {
        setErr(pluginsRes.error)
      }
      if (mktRes.ok) {
        setMarketplaces(mktRes.data.marketplaces)
        setLocalCatalog(mktRes.data.localCatalog)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function act(
    fn: () => Promise<ApiResponse<unknown>>,
    options?: { successMessage?: string; onSuccess?: () => void }
  ) {
    setBusy(true)
    setErr(null)
    try {
      const r = await fn()
      if (!r.ok) {
        setErr(r.error)
        toast.error(r.error || "操作失败")
      } else {
        if (options?.successMessage) toast.success(options.successMessage)
        options?.onSuccess?.()
      }
      await load()
    } finally {
      setBusy(false)
    }
  }

  const installPayload = async (payload: typeof EMPTY_FORM) => {
    const ref = `${payload.pluginName}@${payload.marketplaceName}`
    setInstallingId(ref)
    try {
      await act(
        () =>
          fetchApi("/api/plugins", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
            timeoutMs: 120_000,
          }),
        {
          successMessage: `已安装插件 ${ref}`,
          onSuccess: () => {
            setForm(EMPTY_FORM)
            setDialogOpen(false)
          },
        }
      )
    } finally {
      setInstallingId(null)
    }
  }

  const toggle = (p: Plugin) =>
    act(
      () =>
        fetchApi(`/api/plugins/${encodeURIComponent(p.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: p.enabled ? "disable" : "enable" }),
          timeoutMs: 60_000,
        }),
      {
        successMessage: p.enabled ? `已停用 ${p.id}` : `已启用 ${p.id}`,
      }
    )

  const update = (p: Plugin) =>
    act(
      () =>
        fetchApi(`/api/plugins/${encodeURIComponent(p.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "update" }),
          timeoutMs: 120_000,
        }),
      {
        successMessage: `已更新 ${p.id}`,
      }
    )

  const remove = (p: Plugin) =>
    act(
      () =>
        fetchApi(`/api/plugins/${encodeURIComponent(p.id)}`, {
          method: "DELETE",
          timeoutMs: 60_000,
        }),
      {
        successMessage: `已卸载 ${p.id}`,
      }
    )

  const enabledCount = plugins.filter((p) => p.enabled).length
  const installedIds = new Set(plugins.map((p) => p.id))
  const uninstalledLocal = localCatalog.filter(
    (item) => !installedIds.has(`${item.name}@${item.marketplace}`)
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>
            已安装 <strong className="text-foreground">{plugins.length}</strong>{" "}
            个插件
          </span>
          <span>·</span>
          <span>
            已启用 <strong className="text-foreground">{enabledCount}</strong>{" "}
            个
          </span>
          {marketplaces.length > 0 && (
            <>
              <span>·</span>
              <span>{marketplaces.length} 个插件源</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={busy}
          >
            <RotateCw data-icon="inline-start" />
            刷新
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setDialogOpen(true)}
            disabled={busy}
          >
            <Plus data-icon="inline-start" />
            安装插件
          </Button>
        </div>
      </div>

      {err && plugins.length > 0 && (
        <Notice variant="warning" title="插件操作异常" description={err} />
      )}

      {uninstalledLocal.length > 0 && (
        <SectionCard
          title="仓库内置插件"
          description="一键安装当前项目自带的本地插件；若含 MCP 工具，安装后请在「能力」页签确认工具放行状态。"
          contentClassName="grid gap-3 sm:grid-cols-2"
        >
          {uninstalledLocal.map((item) => {
            const ref = `${item.name}@${item.marketplace}`
            const isInstalling = installingId === ref
            return (
              <ItemCard
                key={ref}
                meta={
                  <div className="flex w-full flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-medium text-foreground">
                        {ref}
                      </span>
                      <Badge variant="outline">本地</Badge>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      disabled={busy}
                      onClick={() =>
                        void installPayload({
                          source: "directory",
                          repoOrPath: item.repoOrPath,
                          marketplaceName: item.marketplace,
                          pluginName: item.name,
                        })
                      }
                    >
                      {isInstalling ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <PackageCheck data-icon="inline-start" />
                      )}
                      {isInstalling ? "安装中…" : "一键安装"}
                    </Button>
                  </div>
                }
              >
                {item.description && (
                  <p className="text-xs text-muted-foreground">
                    {item.description}
                  </p>
                )}
              </ItemCard>
            )
          })}
        </SectionCard>
      )}

      <DataState
        loading={loading}
        error={plugins.length === 0 ? err : null}
        empty={plugins.length === 0}
        onRetry={load}
        emptyIcon={Puzzle}
        emptyTitle="暂无已安装插件"
        emptyDescription="点击右上角「安装插件」从 GitHub 或本地目录添加。"
        skeleton={<Skeleton className="h-40 w-full" />}
      >
        <TableShell minWidth="min-w-[680px]">
          <TableHeader>
            <TableRow>
              <TableHead>插件 ID</TableHead>
              <TableHead>版本</TableHead>
              <TableHead>Scope</TableHead>
              <TableHead>安装路径</TableHead>
              <TableHead>启用</TableHead>
              <TableHead className="w-12 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plugins.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-mono text-xs font-medium">
                  {p.id}
                </TableCell>
                <TableCell>
                  <Badge variant="secondary">{p.version}</Badge>
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{p.scope}</Badge>
                </TableCell>
                <TableCell className="max-w-[260px] truncate font-mono text-xs text-muted-foreground">
                  <span title={p.installPath}>{p.installPath}</span>
                </TableCell>
                <TableCell>
                  <Switch
                    checked={p.enabled}
                    disabled={busy}
                    aria-label={`${p.enabled ? "停用" : "启用"}插件 ${p.id}`}
                    onCheckedChange={() => void toggle(p)}
                  />
                </TableCell>
                <TableCell className="text-right">
                  <RowActions
                    items={[
                      {
                        key: "update",
                        label: "更新",
                        icon: <RotateCw />,
                        disabled: busy,
                        onSelect: () => void update(p),
                      },
                      {
                        key: "remove",
                        label: "卸载",
                        icon: <Trash2 />,
                        variant: "destructive",
                        disabled: busy,
                        separatorBefore: true,
                        onSelect: () => setRemovingPlugin(p),
                      },
                    ]}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableShell>
      </DataState>

      {marketplaces.length > 0 && (
        <SectionCard
          title="已注册插件源（Marketplaces）"
          description="当前 CLAUDE_CONFIG_DIR 已关联的插件仓库或本地目录。"
          contentClassName="flex flex-wrap gap-2"
        >
          {marketplaces.map((m) => (
            <Badge
              key={m.name}
              variant="secondary"
              className="gap-1.5 py-1 font-normal"
            >
              <Store className="size-3" />
              <span className="font-medium">{m.name}</span>
              {(m.repo || m.path) && (
                <span className="font-mono text-xs text-muted-foreground">
                  ({m.repo ?? m.path})
                </span>
              )}
            </Badge>
          ))}
        </SectionCard>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!busy) setDialogOpen(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>安装插件</DialogTitle>
            <DialogDescription>
              支持从 GitHub
              仓库（owner/repo）或服务器本地目录安装；操作会触发运行时热重载。
            </DialogDescription>
          </DialogHeader>

          {marketplaces.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">
                快速填入源：
              </span>
              {marketplaces.map((m) => (
                <Button
                  key={m.name}
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    setForm({
                      ...form,
                      source: m.repo ? "github" : "directory",
                      repoOrPath: m.repo ?? m.path ?? "",
                      marketplaceName: m.name,
                    })
                  }
                >
                  {m.name}
                </Button>
              ))}
            </div>
          )}

          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="pluginSource">来源</FieldLabel>
              <BaseSelect
                items={{ github: "GitHub", directory: "本地目录" }}
                value={form.source}
                onValueChange={(v) => {
                  if (v !== null) setForm({ ...form, source: v })
                }}
              >
                <SelectTrigger id="pluginSource" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="github">GitHub</SelectItem>
                  <SelectItem value="directory">本地目录</SelectItem>
                </SelectContent>
              </BaseSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="pluginRepoOrPath">
                {form.source === "github" ? "owner/repo" : "本地绝对路径"}
              </FieldLabel>
              <Input
                id="pluginRepoOrPath"
                value={form.repoOrPath}
                placeholder={
                  form.source === "github" ? "org/repo" : "/abs/path/to/repo"
                }
                onChange={(e) =>
                  setForm({ ...form, repoOrPath: e.target.value })
                }
              />
              <FieldDescription>
                目录下需包含 .claude-plugin/marketplace.json。
              </FieldDescription>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="pluginMarketplace">
                  marketplace 名
                </FieldLabel>
                <Input
                  id="pluginMarketplace"
                  value={form.marketplaceName}
                  placeholder="例如 prayer-local"
                  onChange={(e) =>
                    setForm({ ...form, marketplaceName: e.target.value })
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="pluginName">插件名</FieldLabel>
                <Input
                  id="pluginName"
                  value={form.pluginName}
                  placeholder="例如 cs"
                  onChange={(e) =>
                    setForm({ ...form, pluginName: e.target.value })
                  }
                />
              </Field>
            </div>
          </FieldGroup>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              onClick={() => void installPayload(form)}
              disabled={
                busy ||
                !form.repoOrPath.trim() ||
                !form.marketplaceName.trim() ||
                !form.pluginName.trim()
              }
            >
              {installingId ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Plus data-icon="inline-start" />
              )}
              {installingId ? "安装中…" : "确认安装"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={removingPlugin !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setRemovingPlugin(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认卸载插件？</AlertDialogTitle>
            <AlertDialogDescription>
              即将卸载插件「{removingPlugin?.id}
              」，卸载后关联的工具与技能将立即失效。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={async (e) => {
                if (!removingPlugin) return
                e.preventDefault()
                e.preventBaseUIHandler()
                const target = removingPlugin
                await remove(target)
                setRemovingPlugin(null)
              }}
            >
              确认卸载
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
