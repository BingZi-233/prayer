import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  readSdkSettingsView,
  updateSdkSettings,
} from "@/lib/model/claude-settings"

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "prayer-sdk-settings-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("claude-settings", () => {
  it("读取时脱敏凭据并过滤敏感自定义 env", () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        model: "opus[1m]",
        fallbackModel: ["sonnet", "haiku"],
        effortLevel: "high",
        language: "simplified chinese",
        alwaysThinkingEnabled: true,
        env: {
          ANTHROPIC_BASE_URL: "https://api.minimaxi.com/anthropic",
          ANTHROPIC_AUTH_TOKEN: "sk-secret-token-1234",
          ANTHROPIC_API_KEY: "ak-9876",
          DISABLE_TELEMETRY: "1",
          MY_PRIVATE_SECRET: "should-not-leak",
        },
        enabledPlugins: { "cs@prayer-local": true },
      }),
      "utf8"
    )

    const view = readSdkSettingsView(dir)
    expect(view.anthropicBaseUrl).toBe("https://api.minimaxi.com/anthropic")
    expect(view.anthropicAuthToken).toBe("••••1234")
    expect(view.anthropicApiKey).toBe("••••9876")
    expect(view.model).toBe("opus[1m]")
    expect(view.fallbackModel).toEqual(["sonnet", "haiku"])
    expect(view.effortLevel).toBe("high")
    expect(view.language).toBe("simplified chinese")
    expect(view.alwaysThinkingEnabled).toBe(true)
    expect(view.customEnv).toEqual([{ key: "DISABLE_TELEMETRY", value: "1" }])
  })

  it("更新时保留未托管字段、正确合并/清空凭据并强制 0600 权限", () => {
    const dir = makeTempDir()
    const target = join(dir, "settings.json")
    writeFileSync(
      target,
      JSON.stringify({
        env: {
          ANTHROPIC_AUTH_TOKEN: "sk-original-9999",
          ANTHROPIC_API_KEY: "ak-old-1111",
          EXISTING_SECRET_KEY: "keep-me",
          DISABLE_TELEMETRY: "1",
        },
        enabledPlugins: { "cs@prayer-local": true },
        hooks: { PreToolUse: [] },
      }),
      "utf8"
    )

    const updated = updateSdkSettings(dir, {
      anthropicAuthToken: "••••9999",
      clearSecrets: ["ANTHROPIC_API_KEY"],
      model: "sonnet",
      effortLevel: "medium",
      cleanupPeriodDays: 14,
      disableSkillShellExecution: true,
      customEnv: [{ key: "ENABLE_TOOL_SEARCH", value: "false" }],
    })

    expect(updated.anthropicAuthToken).toBe("••••9999")
    expect(updated.anthropicApiKey).toBe("")
    expect(updated.model).toBe("sonnet")
    expect(updated.effortLevel).toBe("medium")
    expect(updated.cleanupPeriodDays).toBe(14)
    expect(updated.disableSkillShellExecution).toBe(true)
    expect(updated.customEnv).toEqual([
      { key: "ENABLE_TOOL_SEARCH", value: "false" },
    ])

    const raw = JSON.parse(readFileSync(target, "utf8")) as Record<
      string,
      unknown
    >
    expect(raw.enabledPlugins).toEqual({ "cs@prayer-local": true })
    expect(raw.hooks).toEqual({ PreToolUse: [] })
    const rawEnv = raw.env as Record<string, string>
    expect(rawEnv.ANTHROPIC_AUTH_TOKEN).toBe("sk-original-9999")
    expect(rawEnv.ANTHROPIC_API_KEY).toBeUndefined()
    expect(rawEnv.EXISTING_SECRET_KEY).toBe("keep-me")
    expect(rawEnv.DISABLE_TELEMETRY).toBeUndefined()
    expect(rawEnv.ENABLE_TOOL_SEARCH).toBe("false")

    const mode = lstatSync(target).mode & 0o777
    expect(mode).toBe(0o600)
  })

  it("拒绝读写符号链接 settings.json", () => {
    const dir = makeTempDir()
    const real = join(dir, "real.json")
    writeFileSync(real, "{}", "utf8")
    symlinkSync(real, join(dir, "settings.json"))

    expect(() => readSdkSettingsView(dir)).toThrow(/符号链接/)
    expect(() => updateSdkSettings(dir, { model: "sonnet" })).toThrow(
      /符号链接/
    )
  })
})
