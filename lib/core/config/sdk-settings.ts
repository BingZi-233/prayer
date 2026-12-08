import { z } from "zod"

export const CLAUDE_SETTINGS_SCHEMA_URL =
  "https://json.schemastore.org/claude-code-settings.json"

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const
export type EffortLevelSetting = (typeof EFFORT_LEVELS)[number]

export const SDK_BUILTIN_TOOLS = [
  "WebSearch",
  "WebFetch",
  "Read",
  "Glob",
  "Grep",
  "Bash",
  "Edit",
  "Write",
  "Agent",
] as const
export type SdkBuiltinTool = (typeof SDK_BUILTIN_TOOLS)[number]

export const SDK_BUILTIN_TOOL_META: Record<
  SdkBuiltinTool,
  {
    label: string
    description: string
    risk: "network" | "readonly" | "danger"
  }
> = {
  WebSearch: {
    label: "网页搜索",
    description: "允许模型检索实时互联网信息（会增加上下文 token 消耗）",
    risk: "network",
  },
  WebFetch: {
    label: "网页抓取",
    description: "允许模型抓取指定 URL 网页正文",
    risk: "network",
  },
  Read: {
    label: "读取文件",
    description: "允许模型读取服务器工作区文件",
    risk: "readonly",
  },
  Glob: {
    label: "文件匹配",
    description: "允许按通配符查找文件名",
    risk: "readonly",
  },
  Grep: {
    label: "内容搜索",
    description: "允许在文件中检索文本/正则",
    risk: "readonly",
  },
  Bash: {
    label: "执行命令",
    description: "允许执行 Shell 命令（高危，请谨慎放行）",
    risk: "danger",
  },
  Edit: {
    label: "编辑文件",
    description: "允许修改服务器本地文件（高危）",
    risk: "danger",
  },
  Write: {
    label: "写入文件",
    description: "允许新建或覆盖服务器本地文件（高危）",
    risk: "danger",
  },
  Agent: {
    label: "子 Agent",
    description: "允许派生子 Agent 协作执行多步任务",
    risk: "danger",
  },
}

/** 由结构化表单单独管理的 env 键，不出现在通用自定义 env 列表中。 */
export const MANAGED_ENV_KEYS = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL",
] as const

export const SDK_SECRET_ENV_KEYS = [
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
] as const
export type SdkSecretEnvKey = (typeof SDK_SECRET_ENV_KEYS)[number]

export const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const SECRET_ENV_NAME_RE = /(token|key|secret|password|auth)/i

export function isSecretEnvKey(key: string): boolean {
  return (
    key === "ANTHROPIC_AUTH_TOKEN" ||
    key === "ANTHROPIC_API_KEY" ||
    SECRET_ENV_NAME_RE.test(key)
  )
}

export const customEnvEntrySchema = z.object({
  key: z.string().trim().regex(ENV_NAME_RE, "环境变量名须为字母/数字/下划线"),
  value: z.string(),
})

export const sdkSettingsViewSchema = z.object({
  // 连接与模型
  anthropicBaseUrl: z.string().default(""),
  anthropicAuthToken: z.string().default(""),
  anthropicApiKey: z.string().default(""),
  model: z.string().default(""),
  fallbackModel: z.array(z.string().trim().min(1)).max(3).default([]),
  anthropicModel: z.string().default(""),
  anthropicDefaultOpusModel: z.string().default(""),
  anthropicDefaultSonnetModel: z.string().default(""),
  anthropicDefaultHaikuModel: z.string().default(""),
  claudeCodeSubagentModel: z.string().default(""),
  availableModels: z.array(z.string().trim().min(1)).default([]),

  // 推理与输出
  language: z.string().default(""),
  effortLevel: z.union([z.literal(""), z.enum(EFFORT_LEVELS)]).default(""),
  alwaysThinkingEnabled: z.boolean().default(false),
  showThinkingSummaries: z.boolean().default(false),
  fastMode: z.boolean().default(false),
  outputStyle: z.string().default(""),

  // 上下文、技能与安全
  autoCompactEnabled: z.boolean().default(true),
  cleanupPeriodDays: z.number().int().min(1).default(30),
  skillListingMaxDescChars: z.number().int().min(0).default(1536),
  skillListingBudgetFraction: z.number().min(0).max(1).default(0.01),
  disableSkillShellExecution: z.boolean().default(false),
  disableAllHooks: z.boolean().default(false),

  // 通用非敏感自定义环境变量
  customEnv: z.array(customEnvEntrySchema).default([]),
})

export type SdkSettingsView = z.output<typeof sdkSettingsViewSchema>

export const sdkSettingsPatchSchema = sdkSettingsViewSchema.partial().extend({
  clearSecrets: z.array(z.enum(SDK_SECRET_ENV_KEYS)).optional(),
})

export type SdkSettingsPatch = z.output<typeof sdkSettingsPatchSchema>
