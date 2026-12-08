import { describe, it, expect } from "vitest"
import {
  CS_KB_TOOL,
  CS_KB_TOOL_ID,
  PACKY_TOOL,
  PACKY_TOOL_ID,
  configuredToolAllowlist,
  denyMessage,
  isToolAllowed,
  mcpToolFullName,
  mcpToolShortName,
  mcpToolSuffix,
  toolDecision,
} from "@/lib/model/tool-policy"

describe("mcp 工具名派生", () => {
  it("全名 / 短名 / 后缀从 {plugin,server,tool} 算出", () => {
    expect(mcpToolFullName(CS_KB_TOOL_ID)).toBe(CS_KB_TOOL)
    expect(mcpToolFullName(PACKY_TOOL_ID)).toBe(PACKY_TOOL)
    expect(CS_KB_TOOL).toBe("mcp__plugin_cs_cs__kb_search")
    expect(PACKY_TOOL).toBe("mcp__plugin_packyapi_packyapi__packy")
    expect(mcpToolShortName(CS_KB_TOOL_ID)).toBe("kb_search")
    expect(mcpToolShortName(PACKY_TOOL_ID)).toBe("packy")
    expect(mcpToolSuffix(CS_KB_TOOL_ID)).toBe("__kb_search")
  })

  it("工具名里的冒号换成下划线", () => {
    expect(
      mcpToolFullName({ plugin: "cs", server: "cs", tool: "kb:search" })
    ).toBe("mcp__plugin_cs_cs__kb_search")
  })
})

describe("isToolAllowed", () => {
  it("白名单工具放行:cs kb_search + packyapi + Skill", () => {
    expect(isToolAllowed("mcp__plugin_cs_cs__kb_search", {})).toBe(true)
    expect(isToolAllowed("mcp__plugin_packyapi_packyapi__packy", {})).toBe(true)
    expect(isToolAllowed("Skill", { command: "packyapi" })).toBe(true)
  })
  it("未知 MCP 工具默认拒绝，避免插件安装扩大模型权限", () => {
    expect(isToolAllowed("mcp__plugin_foo_bar__anything", {})).toBe(false)
    expect(isToolAllowed("mcp__whatever", {})).toBe(false)
  })
  it("部署可显式增补合法 MCP 工具名，非法值不会形成通配", () => {
    const allow = configuredToolAllowlist(
      {
        NODE_ENV: "test",
        PRAYER_MCP_ALLOWLIST:
          "mcp__plugin_internal_server__read_status, mcp__bad value, *",
      },
      ["mcp__custom_srv__lookup", "mcp__*"]
    )
    expect(allow.has("mcp__plugin_internal_server__read_status")).toBe(true)
    expect(allow.has("mcp__custom_srv__lookup")).toBe(true)
    expect(allow.has("mcp__bad")).toBe(false)
    expect(allow.has("mcp__*")).toBe(false)
    expect(allow.has("*")).toBe(false)
  })
  it("Bash / Read / WebSearch / WebFetch 禁用", () => {
    expect(isToolAllowed("Bash", { command: "node /a/packy.ts models" })).toBe(
      false
    )
    expect(isToolAllowed("Bash", { command: "rm -rf /" })).toBe(false)
    expect(
      isToolAllowed("Read", {
        file_path: "/x/plugins/packyapi/skills/packyapi/references/docs-map.md",
      })
    ).toBe(false)
    expect(isToolAllowed("Read", { file_path: "/etc/passwd" })).toBe(false)
    // 联网工具已禁(整页正文入 context,无缓存下每 turn 重发放大成本)
    expect(isToolAllowed("WebSearch", {})).toBe(false)
    expect(isToolAllowed("WebFetch", { url: "https://evil.com/x" })).toBe(false)
  })
  it("显式传入 builtinTools 时放行对应内置宿主工具", () => {
    expect(isToolAllowed("WebSearch", {}, [], ["WebSearch", "WebFetch"])).toBe(
      true
    )
    expect(isToolAllowed("WebFetch", {}, [], ["WebSearch", "WebFetch"])).toBe(
      true
    )
    expect(isToolAllowed("Bash", {}, [], ["WebSearch", "WebFetch"])).toBe(false)
  })
  it("其余工具拒绝", () => {
    expect(isToolAllowed("Write", { file_path: "/x" })).toBe(false)
    expect(isToolAllowed("Task", {})).toBe(false)
    expect(isToolAllowed("Edit", { file_path: "/x" })).toBe(false)
  })
})

describe("toolDecision", () => {
  it("命中 allowlist → allow,否则 deny+message;不记账", () => {
    const allow = new Set([CS_KB_TOOL, "Skill"])
    expect(toolDecision("Skill", allow)).toEqual({ behavior: "allow" })
    expect(toolDecision(CS_KB_TOOL, allow)).toEqual({ behavior: "allow" })
    expect(toolDecision("Bash", allow)).toEqual({
      behavior: "deny",
      message: denyMessage("Bash"),
    })
  })
})
