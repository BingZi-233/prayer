import { resolve } from "node:path"
import { describe, it, expect } from "vitest"
import { mcpChildEnv, sdkEnv } from "@/lib/model/sdk-env"

describe("sdkEnv", () => {
  it("剥掉所有 ANTHROPIC_* 让 settings.json 的 env 接管", () => {
    const out = sdkEnv({
      PATH: "/usr/bin",
      HOME: "/home/x",
      CLAUDE_CONFIG_DIR: "/abs/data/claude-config",
      ANTHROPIC_BASE_URL: "https://www.packyapi.ai",
      ANTHROPIC_AUTH_TOKEN: "leak",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "x",
    })
    expect(out.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(out.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(out.ANTHROPIC_DEFAULT_SONNET_MODEL).toBeUndefined()
    // 保留 CONFIG_DIR 与必需变量
    expect(out.CLAUDE_CONFIG_DIR).toBe("/abs/data/claude-config")
    expect(out.PATH).toBe("/usr/bin")
    expect(out.HOME).toBe("/home/x")
  })
  it("丢弃 undefined 值", () => {
    const out = sdkEnv({ A: "1", B: undefined })
    expect(out).toEqual({ A: "1" })
  })
})

describe("mcpChildEnv", () => {
  it("绝对化配置目录,保留 SQLite URI/内存库形态", () => {
    expect(
      mcpChildEnv({ claudeConfigDir: "/abs/cfg", dbPath: ":memory:" })
    ).toEqual({
      CLAUDE_CONFIG_DIR: "/abs/cfg",
      DB_PATH: ":memory:",
    })
    expect(
      mcpChildEnv({ claudeConfigDir: "rel/cfg", dbPath: "./data/agent.db" })
    ).toEqual({
      CLAUDE_CONFIG_DIR: resolve("rel/cfg"),
      DB_PATH: resolve("./data/agent.db"),
    })
  })

  it("纯函数:不写 process.env", () => {
    const prevDir = process.env.CLAUDE_CONFIG_DIR
    const prevDb = process.env.DB_PATH
    process.env.CLAUDE_CONFIG_DIR = "/caller/config"
    process.env.DB_PATH = "/caller/db.sqlite"
    try {
      mcpChildEnv({
        claudeConfigDir: "/probe/config",
        dbPath: ":memory:",
      })
      expect(process.env.CLAUDE_CONFIG_DIR).toBe("/caller/config")
      expect(process.env.DB_PATH).toBe("/caller/db.sqlite")
    } finally {
      if (prevDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevDir
      if (prevDb === undefined) delete process.env.DB_PATH
      else process.env.DB_PATH = prevDb
    }
  })
})
