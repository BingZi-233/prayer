"use client"

import { useState } from "react"
import { Plus, X } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select as BaseSelect,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SectionCard } from "@/components/admin/section-card"
import { SecretInput } from "./secret-input"
import { msToSec } from "./form-values"
import type { ConfigForm } from "./use-config-form"
import type { SdkSettingsForm } from "./use-sdk-settings-form"
import {
  isSecretEnvKey,
  MANAGED_ENV_KEYS,
} from "@/lib/core/config/sdk-settings"

const EFFORT_LABELS: Record<string, string> = {
  "": "跟随模型默认",
  low: "Low（低，更快更省）",
  medium: "Medium（中等）",
  high: "High（高，深度推理）",
  xhigh: "XHigh（极高，支持型号可用）",
}

const OUTPUT_STYLE_PRESETS = [
  "default",
  "Concise",
  "Proactive",
  "Explanatory",
  "Learning",
]

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const MCP_TOOL_NAME_RE = /^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_.:-]+$/
const MANAGED_SET = new Set<string>(MANAGED_ENV_KEYS)

function parseCommaList(raw: string, maxItems?: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[,，\n]+/)) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (maxItems !== undefined && out.length >= maxItems) break
  }
  return out
}

export function SdkConnectionModelCard({ sdk }: { sdk: SdkSettingsForm }) {
  const {
    settings,
    setSettings,
    updateString,
    updateSecret,
    clearSecret,
    undoClearSecret,
    isSecretCleared,
    hasSavedSecret,
  } = sdk

  return (
    <SectionCard
      title="连接与模型"
      description="读写 CLAUDE_CONFIG_DIR/settings.json 中的 API 端点、凭据与模型映射。密钥仅脱敏展示。"
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="anthropicBaseUrl">ANTHROPIC_BASE_URL</FieldLabel>
          <Input
            id="anthropicBaseUrl"
            value={settings.anthropicBaseUrl}
            placeholder="https://api.anthropic.com"
            onChange={(e) => updateString("anthropicBaseUrl", e.target.value)}
          />
          <FieldDescription>
            中转或自定义 Anthropic 兼容端点地址；留空使用官方默认。
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="anthropicAuthToken">
            ANTHROPIC_AUTH_TOKEN
          </FieldLabel>
          <SecretInput
            id="anthropicAuthToken"
            value={settings.anthropicAuthToken}
            placeholder="Bearer / 中转认证令牌"
            hasSaved={hasSavedSecret("ANTHROPIC_AUTH_TOKEN")}
            cleared={isSecretCleared("ANTHROPIC_AUTH_TOKEN")}
            onChange={(v) => updateSecret("ANTHROPIC_AUTH_TOKEN", v)}
            onClear={() => clearSecret("ANTHROPIC_AUTH_TOKEN")}
            onUndoClear={() => undoClearSecret("ANTHROPIC_AUTH_TOKEN")}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="anthropicApiKey">ANTHROPIC_API_KEY</FieldLabel>
          <SecretInput
            id="anthropicApiKey"
            value={settings.anthropicApiKey}
            placeholder="sk-ant-...（可选，与 Auth Token 二选一）"
            hasSaved={hasSavedSecret("ANTHROPIC_API_KEY")}
            cleared={isSecretCleared("ANTHROPIC_API_KEY")}
            onChange={(v) => updateSecret("ANTHROPIC_API_KEY", v)}
            onClear={() => clearSecret("ANTHROPIC_API_KEY")}
            onUndoClear={() => undoClearSecret("ANTHROPIC_API_KEY")}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="sdkModel">默认模型（model）</FieldLabel>
            <Input
              id="sdkModel"
              value={settings.model}
              placeholder="opus[1m] / sonnet"
              onChange={(e) => updateString("model", e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="anthropicModel">
              运行时覆盖（ANTHROPIC_MODEL）
            </FieldLabel>
            <Input
              id="anthropicModel"
              value={settings.anthropicModel}
              placeholder="例如 MiniMax-M3.1-Flash[1m]"
              onChange={(e) => updateString("anthropicModel", e.target.value)}
            />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="fallbackModel">
            备选降级模型链（fallbackModel）
          </FieldLabel>
          <Input
            id="fallbackModel"
            value={settings.fallbackModel.join(", ")}
            placeholder="逗号分隔，最多 3 个，例如 sonnet, haiku"
            onChange={(e) =>
              setSettings({
                ...settings,
                fallbackModel: parseCommaList(e.target.value, 3),
              })
            }
          />
          <FieldDescription>
            主模型过载或不可用时按顺序自动回退（最多 3 个）。
          </FieldDescription>
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="opusModel">Opus 映射</FieldLabel>
            <Input
              id="opusModel"
              value={settings.anthropicDefaultOpusModel}
              placeholder="ANTHROPIC_DEFAULT_OPUS_MODEL"
              onChange={(e) =>
                updateString("anthropicDefaultOpusModel", e.target.value)
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="sonnetModel">Sonnet 映射</FieldLabel>
            <Input
              id="sonnetModel"
              value={settings.anthropicDefaultSonnetModel}
              placeholder="ANTHROPIC_DEFAULT_SONNET_MODEL"
              onChange={(e) =>
                updateString("anthropicDefaultSonnetModel", e.target.value)
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="haikuModel">Haiku 映射</FieldLabel>
            <Input
              id="haikuModel"
              value={settings.anthropicDefaultHaikuModel}
              placeholder="ANTHROPIC_DEFAULT_HAIKU_MODEL"
              onChange={(e) =>
                updateString("anthropicDefaultHaikuModel", e.target.value)
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="subagentModel">子 Agent 模型</FieldLabel>
            <Input
              id="subagentModel"
              value={settings.claudeCodeSubagentModel}
              placeholder="CLAUDE_CODE_SUBAGENT_MODEL"
              onChange={(e) =>
                updateString("claudeCodeSubagentModel", e.target.value)
              }
            />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="availableModels">
            可选模型白名单（availableModels）
          </FieldLabel>
          <Input
            id="availableModels"
            value={settings.availableModels.join(", ")}
            placeholder="留空不限制；逗号分隔模型名"
            onChange={(e) =>
              setSettings({
                ...settings,
                availableModels: parseCommaList(e.target.value),
              })
            }
          />
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}

export function SdkReasoningOutputCard({ sdk }: { sdk: SdkSettingsForm }) {
  const { settings, updateString, updateBoolean } = sdk

  return (
    <SectionCard
      title="推理与输出"
      description="控制 Claude Agent SDK 的思考深度、默认语言与输出风格。"
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="sdkLanguage">
            首选回复语言（language）
          </FieldLabel>
          <Input
            id="sdkLanguage"
            value={settings.language}
            placeholder="simplified chinese"
            onChange={(e) => updateString("language", e.target.value)}
          />
          <FieldDescription>
            例如 simplified chinese、english、japanese；留空跟随系统提示。
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="effortLevel">
            自适应推理强度（effortLevel）
          </FieldLabel>
          <BaseSelect
            items={EFFORT_LABELS}
            value={settings.effortLevel}
            onValueChange={(v) => {
              if (v !== null) updateString("effortLevel", v)
            }}
          >
            <SelectTrigger id="effortLevel" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(EFFORT_LABELS).map(([val, label]) => (
                <SelectItem key={val || "default"} value={val}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </BaseSelect>
        </Field>

        <Field>
          <FieldLabel htmlFor="outputStyle">输出风格（outputStyle）</FieldLabel>
          <Input
            id="outputStyle"
            value={settings.outputStyle}
            placeholder="default / Concise / Explanatory"
            onChange={(e) => updateString("outputStyle", e.target.value)}
          />
          <div className="flex flex-wrap gap-1.5 pt-1">
            {OUTPUT_STYLE_PRESETS.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant={
                  settings.outputStyle === preset ? "secondary" : "outline"
                }
                size="xs"
                onClick={() => updateString("outputStyle", preset)}
              >
                {preset}
              </Button>
            ))}
          </div>
          <FieldDescription>
            若在「对话与自动化 → 回复体验」开启了精简回复，主客服会自动覆盖为
            Concise。
          </FieldDescription>
        </Field>

        <Field orientation="horizontal">
          <Checkbox
            id="alwaysThinkingEnabled"
            checked={settings.alwaysThinkingEnabled}
            onCheckedChange={(v) =>
              updateBoolean("alwaysThinkingEnabled", v === true)
            }
          />
          <FieldLabel htmlFor="alwaysThinkingEnabled">
            默认开启扩展思考（alwaysThinkingEnabled）
          </FieldLabel>
        </Field>

        <Field orientation="horizontal">
          <Checkbox
            id="showThinkingSummaries"
            checked={settings.showThinkingSummaries}
            onCheckedChange={(v) =>
              updateBoolean("showThinkingSummaries", v === true)
            }
          />
          <FieldLabel htmlFor="showThinkingSummaries">
            记录中保留思考摘要（showThinkingSummaries）
          </FieldLabel>
        </Field>

        <Field orientation="horizontal">
          <Checkbox
            id="fastMode"
            checked={settings.fastMode}
            onCheckedChange={(v) => updateBoolean("fastMode", v === true)}
          />
          <FieldLabel htmlFor="fastMode">
            启用快速模式（fastMode，更高吞吐与费率）
          </FieldLabel>
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}

export function SdkContextSecurityCard({ sdk }: { sdk: SdkSettingsForm }) {
  const { settings, updateBoolean, updateNumber, numberValue } = sdk

  return (
    <SectionCard
      title="上下文、技能与安全"
      description="管理会话压缩、历史清理、技能注入预算与安全护栏。"
    >
      <FieldGroup>
        <Field orientation="horizontal">
          <Checkbox
            id="autoCompactEnabled"
            checked={settings.autoCompactEnabled}
            onCheckedChange={(v) =>
              updateBoolean("autoCompactEnabled", v === true)
            }
          />
          <FieldLabel htmlFor="autoCompactEnabled">
            上下文接近上限时自动压缩（autoCompactEnabled）
          </FieldLabel>
        </Field>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="cleanupPeriodDays">会话保留天数</FieldLabel>
            <Input
              id="cleanupPeriodDays"
              inputMode="numeric"
              value={numberValue("cleanupPeriodDays")}
              onChange={(e) =>
                updateNumber("cleanupPeriodDays", e.target.value)
              }
            />
            <FieldDescription>默认 30 天，最小 1。</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="skillListingMaxDescChars">
              技能描述上限(字符)
            </FieldLabel>
            <Input
              id="skillListingMaxDescChars"
              inputMode="numeric"
              value={numberValue("skillListingMaxDescChars")}
              onChange={(e) =>
                updateNumber("skillListingMaxDescChars", e.target.value)
              }
            />
            <FieldDescription>默认 1536。</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="skillListingBudgetFraction">
              技能上下文占比
            </FieldLabel>
            <Input
              id="skillListingBudgetFraction"
              inputMode="decimal"
              value={numberValue("skillListingBudgetFraction")}
              onChange={(e) =>
                updateNumber("skillListingBudgetFraction", e.target.value)
              }
            />
            <FieldDescription>0~1，默认 0.01。</FieldDescription>
          </Field>
        </div>

        <Field orientation="horizontal">
          <Checkbox
            id="disableSkillShellExecution"
            checked={settings.disableSkillShellExecution}
            onCheckedChange={(v) =>
              updateBoolean("disableSkillShellExecution", v === true)
            }
          />
          <FieldLabel htmlFor="disableSkillShellExecution">
            禁用技能内联 Shell 执行（disableSkillShellExecution）
          </FieldLabel>
        </Field>

        <Field orientation="horizontal">
          <Checkbox
            id="disableAllHooks"
            checked={settings.disableAllHooks}
            onCheckedChange={(v) =>
              updateBoolean("disableAllHooks", v === true)
            }
          />
          <FieldLabel htmlFor="disableAllHooks">
            禁用全部 Hooks（disableAllHooks）
          </FieldLabel>
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}

export function SdkRuntimePolicyCard({
  config,
}: {
  config: Pick<
    ConfigForm,
    | "cfg"
    | "setCfg"
    | "updateField"
    | "fieldValue"
    | "unitValue"
    | "updateUnitMs"
  >
}) {
  const { cfg, setCfg, updateField, fieldValue, unitValue, updateUnitMs } =
    config
  const [toolDraft, setToolDraft] = useState("")
  const allowlist = cfg.mcpAllowlist ?? []

  function addTool() {
    const name = toolDraft.trim()
    if (!name) return
    if (!MCP_TOOL_NAME_RE.test(name)) {
      toast.error("工具名须为完整格式：mcp__<server>__<tool>（不支持通配符）")
      return
    }
    if (allowlist.includes(name)) {
      setToolDraft("")
      return
    }
    setCfg({ ...cfg, mcpAllowlist: [...allowlist, name] })
    setToolDraft("")
  }

  function removeTool(name: string) {
    setCfg({
      ...cfg,
      mcpAllowlist: allowlist.filter((item) => item !== name),
    })
  }

  return (
    <SectionCard
      title="运行时限制与 MCP 白名单"
      description="由主进程直接传递给 Agent SDK 的执行边界；保存后立即热重载生效。"
    >
      <FieldGroup>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="sdkMaxTurns">最大推理轮数</FieldLabel>
            <Input
              id="sdkMaxTurns"
              inputMode="numeric"
              value={fieldValue("sdkMaxTurns")}
              onChange={(e) => updateField("sdkMaxTurns", e.target.value)}
            />
            <FieldDescription>1~100，默认 20。</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="sdkTimeoutSec">单次超时(秒)</FieldLabel>
            <Input
              id="sdkTimeoutSec"
              inputMode="numeric"
              value={unitValue(
                "sdkTimeoutMs",
                msToSec(cfg.sdkTimeoutMs ?? 180_000)
              )}
              onChange={(e) =>
                updateUnitMs("sdkTimeoutMs", e.target.value, 1_000)
              }
            />
            <FieldDescription>默认 180 秒；0 关闭。</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="sdkMaxBudgetUsd">单次预算上限(USD)</FieldLabel>
            <Input
              id="sdkMaxBudgetUsd"
              inputMode="decimal"
              value={fieldValue("sdkMaxBudgetUsd")}
              onChange={(e) => updateField("sdkMaxBudgetUsd", e.target.value)}
            />
            <FieldDescription>0 = 不限。</FieldDescription>
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="mcpAllowlistInput">
            额外放行的 MCP 工具
          </FieldLabel>
          <div className="flex gap-2">
            <Input
              id="mcpAllowlistInput"
              value={toolDraft}
              placeholder="mcp__plugin_xxx_server__tool"
              onChange={(e) => setToolDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  addTool()
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addTool}>
              <Plus data-icon="inline-start" />
              添加
            </Button>
          </div>
          <FieldDescription>
            除内置客服/知识库工具外，新装插件的 MCP
            工具须显式加入白名单才可被模型调用。
          </FieldDescription>
          {allowlist.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-2">
              {allowlist.map((tool) => (
                <Badge
                  key={tool}
                  variant="secondary"
                  className="gap-1 font-mono text-xs"
                >
                  {tool}
                  <button
                    type="button"
                    aria-label={`移除 ${tool}`}
                    className="ml-0.5 rounded-full hover:text-destructive"
                    onClick={() => removeTool(tool)}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}

export function SdkCustomEnvCard({ sdk }: { sdk: SdkSettingsForm }) {
  const { settings, setSettings } = sdk
  const [keyDraft, setKeyDraft] = useState("")
  const [valDraft, setValDraft] = useState("")

  function addEnv() {
    const key = keyDraft.trim()
    if (!key) return
    if (!ENV_NAME_RE.test(key)) {
      toast.error("变量名只能包含字母、数字和下划线，且不能以数字开头")
      return
    }
    if (MANAGED_SET.has(key) || isSecretEnvKey(key)) {
      toast.error("凭据与核心模型变量请在「连接与模型」卡片中配置")
      return
    }
    const filtered = settings.customEnv.filter((item) => item.key !== key)
    setSettings({
      ...settings,
      customEnv: [...filtered, { key, value: valDraft }],
    })
    setKeyDraft("")
    setValDraft("")
  }

  function removeEnv(key: string) {
    setSettings({
      ...settings,
      customEnv: settings.customEnv.filter((item) => item.key !== key),
    })
  }

  return (
    <SectionCard
      title="自定义环境变量（settings.json → env）"
      description="透传给 Claude Code 子进程的非敏感开关，如 DISABLE_TELEMETRY、CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC 等。"
    >
      <FieldGroup>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            aria-label="环境变量名"
            value={keyDraft}
            placeholder="变量名，例如 DISABLE_TELEMETRY"
            onChange={(e) => setKeyDraft(e.target.value)}
            className="font-mono text-xs sm:w-1/2"
          />
          <Input
            aria-label="环境变量值"
            value={valDraft}
            placeholder="值，例如 1"
            onChange={(e) => setValDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                addEnv()
              }
            }}
            className="font-mono text-xs sm:w-1/2"
          />
          <Button
            type="button"
            variant="outline"
            onClick={addEnv}
            className="shrink-0"
          >
            <Plus data-icon="inline-start" />
            添加
          </Button>
        </div>

        {settings.customEnv.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-1">
            {settings.customEnv.map((entry) => (
              <div
                key={entry.key}
                className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0 flex-1 truncate font-mono">
                  <span className="font-medium text-foreground">
                    {entry.key}
                  </span>
                  <span className="text-muted-foreground"> = </span>
                  <span className="text-muted-foreground">{entry.value}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`删除 ${entry.key}`}
                  onClick={() => removeEnv(entry.key)}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </FieldGroup>
    </SectionCard>
  )
}
