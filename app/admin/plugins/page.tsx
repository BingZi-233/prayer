"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Puzzle, Plus, RotateCw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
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
import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { SectionCard } from "@/components/admin/section-card"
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

const EMPTY_FORM = {
  source: "github",
  repoOrPath: "",
  marketplaceName: "",
  pluginName: "",
}

export default function PluginsPage() {
  const [plugins, setPlugins] = useState<Plugin[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [removingPlugin, setRemovingPlugin] = useState<Plugin | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)

  async function load() {
    try {
      const r = await fetchApi<Plugin[]>("/api/plugins")
      if (r.ok) {
        setPlugins(r.data)
        setErr(null)
      } else {
        setErr(r.error)
      }
    } finally {
      setLoading(false)
    }
  }
  // 初始加载挪进异步边界:setState 不落在 effect 同步路径上
  useEffect(() => {
    void (async () => {
      await load()
    })()
  }, [])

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

  const install = async () => {
    setInstalling(true)
    try {
      await act(
        () =>
          fetchApi("/api/plugins", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(form),
            timeoutMs: 120_000,
          }),
        {
          successMessage: `已安装插件 ${form.pluginName}`,
          onSuccess: () => setForm(EMPTY_FORM),
        }
      )
    } finally {
      setInstalling(false)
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

  return (
    <PageShell>
      <PageHeader
        title="插件"
        description="安装、更新与启停插件，操作后自动生效；已装插件可启停、更新或卸载。"
      />

      {err && plugins.length > 0 && (
        <Notice variant="warning" title="插件操作异常" description={err} />
      )}

      <SectionCard
        title="添加插件"
        description="GitHub 填写 owner/repo，本地填写绝对路径；市场名与插件名见 marketplace.json。"
      >
        <FieldGroup className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
              {form.source === "github" ? "owner/repo" : "绝对路径"}
            </FieldLabel>
            <Input
              id="pluginRepoOrPath"
              value={form.repoOrPath}
              placeholder={
                form.source === "github" ? "org/repo" : "/abs/path/to/plugins"
              }
              onChange={(e) => setForm({ ...form, repoOrPath: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="pluginMarketplace">marketplace 名</FieldLabel>
            <Input
              id="pluginMarketplace"
              value={form.marketplaceName}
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
              onChange={(e) => setForm({ ...form, pluginName: e.target.value })}
            />
          </Field>
          <div className="sm:col-span-2 lg:col-span-4">
            <Button
              onClick={() => void install()}
              disabled={
                busy ||
                !form.repoOrPath.trim() ||
                !form.marketplaceName.trim() ||
                !form.pluginName.trim()
              }
            >
              {installing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Plus data-icon="inline-start" />
              )}
              {installing ? "安装中…" : "安装"}
            </Button>
          </div>
        </FieldGroup>
      </SectionCard>

      <DataState
        loading={loading}
        error={plugins.length === 0 ? err : null}
        empty={plugins.length === 0}
        onRetry={load}
        emptyIcon={Puzzle}
        emptyTitle="暂无插件"
        emptyDescription="使用上方表单安装插件。"
        skeleton={<Skeleton className="h-40 w-full" />}
      >
        <TableShell minWidth="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>版本</TableHead>
              <TableHead>scope</TableHead>
              <TableHead>启用</TableHead>
              <TableHead className="w-12 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plugins.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-mono text-xs">{p.id}</TableCell>
                <TableCell>
                  <Badge variant="secondary">{p.version}</Badge>
                </TableCell>
                <TableCell>{p.scope}</TableCell>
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
    </PageShell>
  )
}
