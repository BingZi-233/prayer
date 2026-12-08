"use client"

import { useState } from "react"
import { toast } from "sonner"
import {
  Save,
  RotateCcw,
  Cable,
  Brain,
  Settings2,
  Cpu,
  Boxes,
  ArrowUpRight,
  CheckCircle2,
  CircleDot,
} from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { ErrorState } from "@/components/admin/data-state"
import { Notice } from "@/components/admin/notice"
import { cn } from "@/lib/core/utils"

import { useConfigForm } from "@/components/admin/config/use-config-form"
import { useSdkSettingsForm } from "@/components/admin/config/use-sdk-settings-form"
import { QqSettings } from "@/components/admin/config/qq-settings"
import { TgSettings } from "@/components/admin/config/tg-settings"
import { QqBotSettings } from "@/components/admin/config/qqbot-settings"
import { AdminSettings } from "@/components/admin/config/admin-settings"
import { ReplySettings } from "@/components/admin/config/reply-settings"
import { SdkSettings } from "@/components/admin/config/sdk-settings"
import {
  SdkConnectionModelCard,
  SdkContextSecurityCard,
  SdkCustomEnvCard,
  SdkReasoningOutputCard,
  SdkRuntimePolicyCard,
} from "@/components/admin/config/sdk-panel"
import { PluginsPanel } from "@/components/admin/config/plugins-panel"
import { CapabilitiesPanel } from "@/components/admin/config/capabilities-panel"
import { SessionSettings } from "@/components/admin/config/session-settings"
import { KnowledgePrefetchSettings } from "@/components/admin/config/knowledge-settings"
import { ReflectSettings } from "@/components/admin/config/reflect-settings"
import { ProactiveSettings } from "@/components/admin/config/proactive-settings"
import { NotifySettings } from "@/components/admin/config/notify-settings"
import { StorageSettings } from "@/components/admin/config/storage-settings"
import { BrandSettings } from "@/components/admin/config/brand-settings"

const CATEGORIES = [
  {
    value: "general",
    label: "通用与对话",
    icon: Settings2,
    description: "品牌名称、管理面会话、回复策略与主动触达",
  },
  {
    value: "channels",
    label: "渠道接入",
    icon: Cable,
    description: "QQ、Telegram 与 QQ 官方机器人的连接与白名单",
  },
  {
    value: "sdk",
    label: "模型与 SDK",
    icon: Cpu,
    description: "Claude Agent SDK 模型、推理预算、权限策略与环境路径",
  },
  {
    value: "extensions",
    label: "插件与能力",
    icon: Boxes,
    description: "内置工具放行、MCP 能力白名单与插件生命周期（即时生效）",
  },
  {
    value: "knowledge",
    label: "知识与通知",
    icon: Brain,
    description: "知识预取、自动反思与运营通知推送",
  },
] as const

type CategoryValue = (typeof CATEGORIES)[number]["value"]

// 卡片瀑布流双列:宽屏两列独立纵向排布,窄屏单列,避免一侧卡片过高导致另一侧出现大块空白。
function SettingsGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="columns-1 gap-4 xl:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid">
      {children}
    </div>
  )
}

function SectionGroup({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5 px-0.5">
        <h2 className="text-sm font-medium text-foreground">{title}</h2>
        {description && (
          <p className="text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  )
}

function OverviewJumpCard({
  label,
  value,
  hint,
  icon: Icon,
  active,
  onClick,
}: {
  label: string
  value: string
  hint: string
  icon: React.ComponentType<{ className?: string }>
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group flex flex-col justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        active && "border-primary/50 bg-accent/50"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <ArrowUpRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="truncate text-base font-semibold tracking-tight tabular-nums">
          {value}
        </span>
        <span className="truncate text-[11px] text-muted-foreground">
          {hint}
        </span>
      </div>
    </button>
  )
}

export default function ConfigPage() {
  const [activeTab, setActiveTab] = useState<CategoryValue>("general")

  const {
    cfg,
    busy: configBusy,
    dirty: configDirty,
    save: saveConfig,
    error,
    reload,
    resetDraft: resetConfigDraft,
    setCfg,
    updateField,
    fieldValue,
    unitValue,
    updateUnitMs,
    updateSecret,
    clearSecret,
    undoClearSecret,
    isSecretCleared,
    hasSavedSecret,
    groups,
    groupsLoading,
    admins,
    adminsLoading,
    enabledQqIds,
    enabledTgIds,
    enabledQqBotIds,
    adminQq,
    toggleGroup,
    adminLabel,
    toggleExtraAt,
    groupName,
    tgChatDraft,
    setTgChatDraft,
    addTgChat,
    removeTgChat,
    tgTokenConfigured,
    tgBypassWarn,
    tgChannel,
    tgChatTitle,
    qqbotChatDraft,
    setQqbotChatDraft,
    addQqBotGroup,
    removeQqBotGroup,
    qqbotConfigured,
    qqbotChannel,
    setAdminChannel,
    setAdminChatId,
    adminGroupOptions,
    adminTgOptions,
  } = useConfigForm()

  const sdkForm = useSdkSettingsForm()

  const busy = configBusy || sdkForm.busy
  const dirty = configDirty || sdkForm.dirty

  const dirtyScopeLabel =
    configDirty && sdkForm.dirty
      ? "系统配置与 SDK 设置"
      : sdkForm.dirty
        ? "SDK 设置"
        : "系统配置"

  function resetDraft() {
    if (configDirty) resetConfigDraft()
    if (sdkForm.dirty) sdkForm.resetDraft()
  }

  async function save() {
    if (configDirty && sdkForm.dirty) {
      const okConfig = await saveConfig(true)
      const okSdk = await sdkForm.save(true)
      if (okConfig && okSdk) {
        toast.success("配置与 SDK 设置已保存并生效")
      }
      return
    }
    if (configDirty) {
      await saveConfig()
      return
    }
    if (sdkForm.dirty) {
      await sdkForm.save()
    }
  }

  const totalEnabledChats =
    enabledQqIds.length + enabledTgIds.length + enabledQqBotIds.length
  const enabledToolsCount =
    (cfg?.sdkBuiltinTools?.length ?? 0) + (cfg?.mcpAllowlist?.length ?? 0)
  const activeCategoryMeta = CATEGORIES.find((c) => c.value === activeTab)

  return (
    <PageShell>
      <PageHeader
        title="系统配置"
        description="统一管理渠道接入、Claude Agent SDK、工具能力与知识自动化策略。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {cfg && (
              <Badge
                variant={dirty ? "secondary" : "outline"}
                className="h-7 px-2.5 text-xs"
              >
                {dirty ? (
                  <>
                    <CircleDot
                      data-icon="inline-start"
                      className="text-primary"
                    />
                    待保存：{dirtyScopeLabel}
                  </>
                ) : (
                  <>
                    <CheckCircle2
                      data-icon="inline-start"
                      className="text-muted-foreground"
                    />
                    已同步
                  </>
                )}
              </Badge>
            )}
            {dirty && (
              <Button
                type="button"
                variant="outline"
                onClick={resetDraft}
                disabled={busy}
              >
                <RotateCcw data-icon="inline-start" />
                放弃更改
              </Button>
            )}
            <Button onClick={save} disabled={busy || !cfg || !dirty}>
              {busy ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {busy ? "保存中…" : "保存并生效"}
            </Button>
          </div>
        }
      />

      {error && <ErrorState description={error} onRetry={reload} />}
      {!cfg && !error && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      )}

      {cfg && (
        <div className="flex flex-col gap-5">
          {/* 实时配置概览：点击卡片可直接跳转到对应分类 */}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <OverviewJumpCard
              label="渠道与会话"
              icon={Cable}
              value={
                totalEnabledChats > 0
                  ? `${totalEnabledChats} 个生效会话`
                  : "暂未启用会话"
              }
              hint={`QQ ${enabledQqIds.length} · TG ${enabledTgIds.length} · 官方 ${enabledQqBotIds.length}`}
              active={activeTab === "channels"}
              onClick={() => setActiveTab("channels")}
            />
            <OverviewJumpCard
              label="模型与 SDK"
              icon={Cpu}
              value={sdkForm.settings?.model?.trim() || "默认模型"}
              hint={`推理 ${sdkForm.settings?.effortLevel || "default"} · ${
                sdkForm.settings?.alwaysThinkingEnabled
                  ? "Thinking 开启"
                  : "Thinking 按需"
              }`}
              active={activeTab === "sdk"}
              onClick={() => setActiveTab("sdk")}
            />
            <OverviewJumpCard
              label="工具与能力"
              icon={Boxes}
              value={
                enabledToolsCount > 0
                  ? `${enabledToolsCount} 项已放行`
                  : "仅默认对话"
              }
              hint={`内置工具 ${cfg.sdkBuiltinTools?.length ?? 0} · MCP ${cfg.mcpAllowlist?.length ?? 0}`}
              active={activeTab === "extensions"}
              onClick={() => setActiveTab("extensions")}
            />
            <OverviewJumpCard
              label="知识与自动化"
              icon={Brain}
              value={
                cfg.kbPrefetchEnabled !== false
                  ? `KB 预取 Top ${cfg.kbPrefetchTopK}`
                  : "KB 预取已关闭"
              }
              hint={`主动触达 ${cfg.proactiveEnabled ? "开" : "关"} · 自动升格 ${
                cfg.reflectPromoteMs > 0 ? "开" : "关"
              }`}
              active={activeTab === "knowledge"}
              onClick={() => setActiveTab("knowledge")}
            />
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as CategoryValue)}
          >
            <div className="flex flex-col gap-2">
              {/* 窄屏标签放不下,横向滚动而不是换行 */}
              <div className="-mx-1 overflow-x-auto px-1 pb-1">
                <TabsList className="w-max">
                  {CATEGORIES.map((c) => (
                    <TabsTrigger key={c.value} value={c.value}>
                      <c.icon data-icon="inline-start" />
                      {c.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              {activeCategoryMeta && (
                <p className="text-xs text-muted-foreground">
                  {activeCategoryMeta.description}
                </p>
              )}
            </div>

            <TabsContent value="general" className="pt-4">
              <div className="flex flex-col gap-6">
                <SectionGroup
                  title="身份与管理"
                  description="设置机器人品牌显示名称以及用于接收管理命令与通知的管理面会话。"
                >
                  <SettingsGrid>
                    <BrandSettings cfg={cfg} updateField={updateField} />
                    <AdminSettings
                      cfg={cfg}
                      updateField={updateField}
                      fieldValue={fieldValue}
                      groups={groups}
                      groupsLoading={groupsLoading}
                      adminQq={adminQq}
                      setAdminChannel={setAdminChannel}
                      setAdminChatId={setAdminChatId}
                      adminGroupOptions={adminGroupOptions}
                      adminTgOptions={adminTgOptions}
                    />
                  </SettingsGrid>
                </SectionGroup>

                <SectionGroup
                  title="回复、会话与主动触达"
                  description="控制群聊触发方式、会话续接窗口与冷场主动发言规则。"
                >
                  <SettingsGrid>
                    <ReplySettings
                      cfg={cfg}
                      setCfg={setCfg}
                      updateField={updateField}
                      fieldValue={fieldValue}
                    />
                    <SessionSettings
                      cfg={cfg}
                      unitValue={unitValue}
                      updateUnitMs={updateUnitMs}
                    />
                    <ProactiveSettings
                      cfg={cfg}
                      setCfg={setCfg}
                      updateField={updateField}
                      fieldValue={fieldValue}
                      unitValue={unitValue}
                      updateUnitMs={updateUnitMs}
                    />
                  </SettingsGrid>
                </SectionGroup>
              </div>
            </TabsContent>

            <TabsContent value="channels" className="pt-4">
              <SettingsGrid>
                <QqSettings
                  cfg={cfg}
                  setCfg={setCfg}
                  updateField={updateField}
                  fieldValue={fieldValue}
                  updateSecret={updateSecret}
                  clearSecret={clearSecret}
                  undoClearSecret={undoClearSecret}
                  isSecretCleared={isSecretCleared}
                  hasSavedSecret={hasSavedSecret}
                  groups={groups}
                  groupsLoading={groupsLoading}
                  admins={admins}
                  adminsLoading={adminsLoading}
                  enabledQqIds={enabledQqIds}
                  adminQq={adminQq}
                  toggleGroup={toggleGroup}
                  adminLabel={adminLabel}
                  toggleExtraAt={toggleExtraAt}
                  groupName={groupName}
                />
                <TgSettings
                  cfg={cfg}
                  setCfg={setCfg}
                  updateSecret={updateSecret}
                  clearSecret={clearSecret}
                  undoClearSecret={undoClearSecret}
                  isSecretCleared={isSecretCleared}
                  hasSavedSecret={hasSavedSecret}
                  enabledTgIds={enabledTgIds}
                  tgChatDraft={tgChatDraft}
                  setTgChatDraft={setTgChatDraft}
                  addTgChat={addTgChat}
                  removeTgChat={removeTgChat}
                  tgTokenConfigured={tgTokenConfigured}
                  tgBypassWarn={tgBypassWarn}
                  tgChannel={tgChannel}
                  tgChatTitle={tgChatTitle}
                />
                <QqBotSettings
                  cfg={cfg}
                  setCfg={setCfg}
                  updateSecret={updateSecret}
                  clearSecret={clearSecret}
                  undoClearSecret={undoClearSecret}
                  isSecretCleared={isSecretCleared}
                  hasSavedSecret={hasSavedSecret}
                  enabledQqBotIds={enabledQqBotIds}
                  qqbotChatDraft={qqbotChatDraft}
                  setQqbotChatDraft={setQqbotChatDraft}
                  addQqBotGroup={addQqBotGroup}
                  removeQqBotGroup={removeQqBotGroup}
                  qqbotConfigured={qqbotConfigured}
                  qqbotChannel={qqbotChannel}
                />
              </SettingsGrid>
            </TabsContent>

            <TabsContent value="sdk" className="pt-4">
              <div className="flex flex-col gap-6">
                {sdkForm.error && (
                  <ErrorState
                    description={sdkForm.error}
                    onRetry={sdkForm.reload}
                  />
                )}
                {!sdkForm.settings && !sdkForm.error && (
                  <Skeleton className="h-72 w-full rounded-xl" />
                )}
                {sdkForm.settings && (
                  <SectionGroup
                    title="Claude Agent SDK 参数与运行策略"
                    description="对应 CLAUDE_CONFIG_DIR/settings.json 与单轮运行预算控制，修改后需保存生效。"
                  >
                    <div className="flex flex-col gap-4">
                      <SettingsGrid>
                        <SdkConnectionModelCard
                          sdk={{ ...sdkForm, settings: sdkForm.settings }}
                        />
                        <SdkReasoningOutputCard
                          sdk={{ ...sdkForm, settings: sdkForm.settings }}
                        />
                        <SdkContextSecurityCard
                          sdk={{ ...sdkForm, settings: sdkForm.settings }}
                        />
                        <SdkRuntimePolicyCard
                          config={{
                            cfg,
                            setCfg,
                            updateField,
                            fieldValue,
                            unitValue,
                            updateUnitMs,
                          }}
                        />
                      </SettingsGrid>
                      <SdkCustomEnvCard
                        sdk={{ ...sdkForm, settings: sdkForm.settings }}
                      />
                    </div>
                  </SectionGroup>
                )}

                <SectionGroup
                  title="运行环境与存储路径"
                  description="SDK 配置目录与本地 SQLite 数据库路径。"
                >
                  <SettingsGrid>
                    <SdkSettings cfg={cfg} updateField={updateField} />
                    <StorageSettings cfg={cfg} />
                  </SettingsGrid>
                </SectionGroup>
              </div>
            </TabsContent>

            <TabsContent value="extensions" className="pt-4">
              <div className="flex flex-col gap-6">
                <Notice
                  variant="info"
                  title="本页操作即时生效"
                  description="内置工具放行、MCP 白名单切换以及插件的安装、启停与卸载会直接写入配置并刷新能力缓存，无需点击右上角「保存并生效」。"
                />

                <SectionGroup
                  title="能力总览与工具放行"
                  description="管理内置工具（如 WebSearch、WebFetch、Read 等）、MCP 服务与 Skills。"
                >
                  <CapabilitiesPanel
                    mcpAllowlist={cfg.mcpAllowlist ?? []}
                    sdkBuiltinTools={cfg.sdkBuiltinTools ?? []}
                    onConfigUpdated={() => reload()}
                  />
                </SectionGroup>

                <SectionGroup
                  title="插件管理"
                  description="从 Git 仓库或本地目录安装、更新与启停 Claude Code 插件。"
                >
                  <PluginsPanel />
                </SectionGroup>
              </div>
            </TabsContent>

            <TabsContent value="knowledge" className="pt-4">
              <SettingsGrid>
                <KnowledgePrefetchSettings
                  cfg={cfg}
                  setCfg={setCfg}
                  updateField={updateField}
                  fieldValue={fieldValue}
                />
                <ReflectSettings
                  cfg={cfg}
                  updateField={updateField}
                  fieldValue={fieldValue}
                  unitValue={unitValue}
                  updateUnitMs={updateUnitMs}
                />
                <NotifySettings cfg={cfg} setCfg={setCfg} />
              </SettingsGrid>
            </TabsContent>
          </Tabs>
        </div>
      )}

      {dirty && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card/95 px-4 py-2.5 text-xs shadow-sm backdrop-blur-sm">
          <div className="flex items-center gap-2 text-muted-foreground">
            <CircleDot className="size-3.5 text-primary" />
            <span>有未保存的改动（{dirtyScopeLabel}），保存后立即生效。</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetDraft}
              disabled={busy}
            >
              <RotateCcw data-icon="inline-start" />
              放弃更改
            </Button>
            <Button size="sm" onClick={save} disabled={busy || !cfg}>
              {busy ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {busy ? "保存中…" : "保存并生效"}
            </Button>
          </div>
        </div>
      )}
    </PageShell>
  )
}
