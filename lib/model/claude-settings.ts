import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { maskSecret, mergeSecret } from "../core/settings-writer"
import {
  EFFORT_LEVELS,
  ENV_NAME_RE,
  MANAGED_ENV_KEYS,
  isSecretEnvKey,
  type EffortLevelSetting,
  type SdkSecretEnvKey,
  type SdkSettingsPatch,
  type SdkSettingsView,
} from "../core/config/sdk-settings"

export {
  CLAUDE_SETTINGS_SCHEMA_URL,
  EFFORT_LEVELS,
  MANAGED_ENV_KEYS,
  SDK_SECRET_ENV_KEYS,
  customEnvEntrySchema,
  isSecretEnvKey,
  sdkSettingsPatchSchema,
  sdkSettingsViewSchema,
  type EffortLevelSetting,
  type SdkSecretEnvKey,
  type SdkSettingsPatch,
  type SdkSettingsView,
} from "../core/config/sdk-settings"

const RESTRICTED_FILE_MODE = 0o600

type RawSettingsRecord = Record<string, unknown>

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : ""
}

function asBoolean(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback
}

function asInt(v: unknown, fallback: number, min: number): number {
  if (typeof v === "number" && Number.isFinite(v)) {
    const n = Math.round(v)
    if (n >= min) return n
  }
  return fallback
}

function asNumber(
  v: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof v === "number" && Number.isFinite(v)) {
    if (v >= min && v <= max) return v
  }
  return fallback
}

function asStringArray(v: unknown, maxItems?: number): string[] {
  if (!Array.isArray(v)) return []
  const list = v
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
  return maxItems !== undefined ? list.slice(0, maxItems) : list
}

export function settingsFilePath(claudeConfigDir: string): string {
  return resolve(claudeConfigDir, "settings.json")
}

export function readRawClaudeSettings(
  claudeConfigDir: string
): RawSettingsRecord {
  const path = settingsFilePath(claudeConfigDir)
  try {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error("settings.json 必须是普通文件，不能是符号链接")
    }
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown
    return isPlainRecord(parsed) ? parsed : {}
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err ? String(err.code) : ""
    if (code === "ENOENT") return {}
    throw err
  }
}

export function toSdkSettingsView(raw: RawSettingsRecord): SdkSettingsView {
  const env = isPlainRecord(raw.env) ? raw.env : {}
  const managedSet = new Set<string>(MANAGED_ENV_KEYS)
  const customEnv: { key: string; value: string }[] = []
  for (const [k, v] of Object.entries(env)) {
    if (managedSet.has(k)) continue
    if (typeof v !== "string") continue
    if (isSecretEnvKey(k)) continue
    customEnv.push({ key: k, value: v })
  }

  const rawEffort = asString(raw.effortLevel)
  const effortLevel = (EFFORT_LEVELS as readonly string[]).includes(rawEffort)
    ? (rawEffort as EffortLevelSetting)
    : ""

  return {
    anthropicBaseUrl: asString(env.ANTHROPIC_BASE_URL),
    anthropicAuthToken: maskSecret(asString(env.ANTHROPIC_AUTH_TOKEN)),
    anthropicApiKey: maskSecret(asString(env.ANTHROPIC_API_KEY)),
    model: asString(raw.model),
    fallbackModel: asStringArray(raw.fallbackModel, 3),
    anthropicModel: asString(env.ANTHROPIC_MODEL),
    anthropicDefaultOpusModel: asString(env.ANTHROPIC_DEFAULT_OPUS_MODEL),
    anthropicDefaultSonnetModel: asString(env.ANTHROPIC_DEFAULT_SONNET_MODEL),
    anthropicDefaultHaikuModel: asString(env.ANTHROPIC_DEFAULT_HAIKU_MODEL),
    claudeCodeSubagentModel: asString(env.CLAUDE_CODE_SUBAGENT_MODEL),
    availableModels: asStringArray(raw.availableModels),

    language: asString(raw.language),
    effortLevel,
    alwaysThinkingEnabled: asBoolean(raw.alwaysThinkingEnabled, false),
    showThinkingSummaries: asBoolean(raw.showThinkingSummaries, false),
    fastMode: asBoolean(raw.fastMode, false),
    outputStyle: asString(raw.outputStyle),

    autoCompactEnabled: asBoolean(raw.autoCompactEnabled, true),
    cleanupPeriodDays: asInt(raw.cleanupPeriodDays, 30, 1),
    skillListingMaxDescChars: asInt(raw.skillListingMaxDescChars, 1536, 0),
    skillListingBudgetFraction: asNumber(
      raw.skillListingBudgetFraction,
      0.01,
      0,
      1
    ),
    disableSkillShellExecution: asBoolean(
      raw.disableSkillShellExecution,
      false
    ),
    disableAllHooks: asBoolean(raw.disableAllHooks, false),

    customEnv,
  }
}

export function readSdkSettingsView(claudeConfigDir: string): SdkSettingsView {
  return toSdkSettingsView(readRawClaudeSettings(claudeConfigDir))
}

function setOrDeleteString(
  target: Record<string, unknown>,
  key: string,
  value: string | undefined
) {
  if (value === undefined) return
  const trimmed = value.trim()
  if (trimmed === "") delete target[key]
  else target[key] = trimmed
}

function setOrDeleteArray(
  target: Record<string, unknown>,
  key: string,
  value: string[] | undefined
) {
  if (value === undefined) return
  const cleaned = value.map((s) => s.trim()).filter(Boolean)
  if (cleaned.length === 0) delete target[key]
  else target[key] = cleaned
}

export function mergeRawClaudeSettings(
  existing: RawSettingsRecord,
  patch: SdkSettingsPatch
): RawSettingsRecord {
  const next: RawSettingsRecord = { ...existing }
  const existingEnv = isPlainRecord(existing.env) ? existing.env : {}
  const nextEnv: Record<string, unknown> = { ...existingEnv }

  // 1. 凭据与 env 内模型字段
  setOrDeleteString(nextEnv, "ANTHROPIC_BASE_URL", patch.anthropicBaseUrl)
  setOrDeleteString(nextEnv, "ANTHROPIC_MODEL", patch.anthropicModel)
  setOrDeleteString(
    nextEnv,
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    patch.anthropicDefaultOpusModel
  )
  setOrDeleteString(
    nextEnv,
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    patch.anthropicDefaultSonnetModel
  )
  setOrDeleteString(
    nextEnv,
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    patch.anthropicDefaultHaikuModel
  )
  setOrDeleteString(
    nextEnv,
    "CLAUDE_CODE_SUBAGENT_MODEL",
    patch.claudeCodeSubagentModel
  )

  const cleared = new Set<SdkSecretEnvKey>(patch.clearSecrets ?? [])
  const secretPairs: [SdkSecretEnvKey, string | undefined][] = [
    ["ANTHROPIC_AUTH_TOKEN", patch.anthropicAuthToken],
    ["ANTHROPIC_API_KEY", patch.anthropicApiKey],
  ]
  for (const [envKey, incoming] of secretPairs) {
    if (cleared.has(envKey)) {
      delete nextEnv[envKey]
    } else if (incoming !== undefined) {
      const prev = asString(existingEnv[envKey])
      const merged = mergeSecret(prev, incoming.trim())
      if (merged) nextEnv[envKey] = merged
      else delete nextEnv[envKey]
    }
  }

  // 2. 非敏感自定义 env：保留原有未知非敏感键以外的调整，先删旧非敏感非托管键再写入新表
  if (patch.customEnv !== undefined) {
    const managedSet = new Set<string>(MANAGED_ENV_KEYS)
    for (const k of Object.keys(nextEnv)) {
      if (managedSet.has(k) || isSecretEnvKey(k)) continue
      delete nextEnv[k]
    }
    for (const entry of patch.customEnv) {
      const k = entry.key.trim()
      if (!k || managedSet.has(k) || isSecretEnvKey(k)) continue
      if (!ENV_NAME_RE.test(k)) continue
      nextEnv[k] = entry.value
    }
  }

  if (Object.keys(nextEnv).length > 0) {
    next.env = nextEnv
  } else {
    delete next.env
  }

  // 3. 顶层模型与行为字段
  setOrDeleteString(next, "model", patch.model)
  setOrDeleteArray(next, "fallbackModel", patch.fallbackModel)
  setOrDeleteArray(next, "availableModels", patch.availableModels)
  setOrDeleteString(next, "language", patch.language)
  setOrDeleteString(next, "effortLevel", patch.effortLevel)
  setOrDeleteString(next, "outputStyle", patch.outputStyle)

  if (patch.alwaysThinkingEnabled !== undefined) {
    next.alwaysThinkingEnabled = patch.alwaysThinkingEnabled
  }
  if (patch.showThinkingSummaries !== undefined) {
    next.showThinkingSummaries = patch.showThinkingSummaries
  }
  if (patch.fastMode !== undefined) {
    next.fastMode = patch.fastMode
  }
  if (patch.autoCompactEnabled !== undefined) {
    next.autoCompactEnabled = patch.autoCompactEnabled
  }
  if (patch.cleanupPeriodDays !== undefined) {
    next.cleanupPeriodDays = patch.cleanupPeriodDays
  }
  if (patch.skillListingMaxDescChars !== undefined) {
    next.skillListingMaxDescChars = patch.skillListingMaxDescChars
  }
  if (patch.skillListingBudgetFraction !== undefined) {
    next.skillListingBudgetFraction = patch.skillListingBudgetFraction
  }
  if (patch.disableSkillShellExecution !== undefined) {
    next.disableSkillShellExecution = patch.disableSkillShellExecution
  }
  if (patch.disableAllHooks !== undefined) {
    next.disableAllHooks = patch.disableAllHooks
  }

  return next
}

/** 原子写入 settings.json，并强制 0o600 权限（不跟随符号链接）。 */
export function writeRawClaudeSettings(
  claudeConfigDir: string,
  data: RawSettingsRecord
): void {
  const target = settingsFilePath(claudeConfigDir)
  try {
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error("settings.json 必须是普通文件，拒绝写入符号链接")
    }
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err ? String(err.code) : ""
    if (code !== "ENOENT") throw err
  }

  mkdirSync(dirname(target), { recursive: true })
  const tmp = join(
    dirname(target),
    `.settings.json.tmp.${process.pid}.${Date.now()}`
  )
  const content = `${JSON.stringify(data, null, 2)}\n`
  let fd: number | undefined
  try {
    fd = openSync(
      tmp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      RESTRICTED_FILE_MODE
    )
    writeSync(fd, content, 0, "utf8")
    const opened = fstatSync(fd)
    if (opened.isFile()) {
      fchmodSync(fd, RESTRICTED_FILE_MODE)
    }
    closeSync(fd)
    fd = undefined
    renameSync(tmp, target)
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        // ignore close error
      }
    }
    try {
      unlinkSync(tmp)
    } catch {
      // ignore cleanup error
    }
    throw err
  }
}

export function updateSdkSettings(
  claudeConfigDir: string,
  patch: SdkSettingsPatch
): SdkSettingsView {
  const existing = readRawClaudeSettings(claudeConfigDir)
  const merged = mergeRawClaudeSettings(existing, patch)
  writeRawClaudeSettings(claudeConfigDir, merged)
  return toSdkSettingsView(merged)
}
