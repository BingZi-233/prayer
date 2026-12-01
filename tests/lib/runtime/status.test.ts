import { describe, expect, it } from "vitest"
import type { ChannelStatus } from "@/lib/core/chat/types"
import {
  buildRuntimeReadiness,
  buildRuntimeStatus,
  collectUnavailableChannels,
  effectiveRuntimeState,
  isRuntimeReady,
  runtimeFailureMessage,
  sanitizeDiagnostic,
} from "@/lib/runtime/status"

const qqUp: ChannelStatus = { id: "qq", connected: true }
const qqDown: ChannelStatus = {
  id: "qq",
  connected: false,
  lastError: "boom",
}

describe("runtimeFailureMessage", () => {
  it("error 态回 lastError，缺省文案兜底", () => {
    expect(runtimeFailureMessage({ state: "error", lastError: "x" })).toBe("x")
    expect(runtimeFailureMessage({ state: "error" })).toBe("运行时启动失败")
  })

  it("degraded 仅在有 lastError 时算失败", () => {
    expect(
      runtimeFailureMessage({ state: "degraded", lastError: "down" })
    ).toBe("down")
    expect(runtimeFailureMessage({ state: "degraded" })).toBeUndefined()
  })

  it("running/stopped 不算失败", () => {
    expect(
      runtimeFailureMessage({ state: "running", lastError: "x" })
    ).toBeUndefined()
    expect(runtimeFailureMessage({ state: "stopped" })).toBeUndefined()
  })
})

describe("isRuntimeReady / effectiveRuntimeState", () => {
  it("只有 running 且必要通道全通才 ready", () => {
    const base = {
      channels: [qqUp],
      requiredChannels: ["qq" as const],
      failureRequiredChannels: [] as ("qq" | "tg")[],
    }
    expect(isRuntimeReady({ state: "running", ...base })).toBe(true)
    expect(isRuntimeReady({ state: "degraded", ...base })).toBe(false)
    expect(
      isRuntimeReady({
        state: "running",
        channels: [qqDown],
        requiredChannels: ["qq"],
        failureRequiredChannels: [],
      })
    ).toBe(false)
  })

  it("running 但未就绪对外显示 degraded", () => {
    expect(effectiveRuntimeState("running", false)).toBe("degraded")
    expect(effectiveRuntimeState("running", true)).toBe("running")
    expect(effectiveRuntimeState("error", false)).toBe("error")
  })
})

describe("collectUnavailableChannels / 视图装配", () => {
  it("缺注册通道补占位错误", () => {
    expect(collectUnavailableChannels([], ["tg"])).toEqual([
      {
        id: "tg",
        connected: false,
        lastError: "channel not registered (missing credentials or adapter)",
      },
    ])
  })

  it("buildRuntimeStatus 脱敏 lastError 并按就绪改写 state", () => {
    const secret = "sk-ant-api03-abcdefghijklmnop"
    const status = buildRuntimeStatus({
      state: "running",
      channels: [{ id: "qq", connected: false, lastError: `token=${secret}` }],
      requiredChannels: ["qq"],
      failureRequiredChannels: [],
      sessionCount: 3,
      handoffQueue: 1,
      lastError: `provider failed token=${secret}`,
    })
    expect(status.state).toBe("degraded")
    expect(status.ready).toBe(false)
    expect(status.sessionCount).toBe(3)
    expect(status.lastError).toContain("[REDACTED]")
    expect(status.lastError).not.toContain(secret)
    expect(status.channels[0]?.lastError).not.toContain(secret)
  })

  it("buildRuntimeReadiness 列出不可用必要通道", () => {
    const readiness = buildRuntimeReadiness({
      state: "running",
      channels: [qqUp],
      requiredChannels: ["qq", "tg"],
      failureRequiredChannels: [],
    })
    expect(readiness.ready).toBe(false)
    expect(readiness.requiredChannels).toEqual(["qq", "tg"])
    expect(readiness.unavailableChannels.map((c) => c.id)).toEqual(["tg"])
  })

  it("sanitizeDiagnostic 空值保持 undefined", () => {
    expect(sanitizeDiagnostic(undefined)).toBeUndefined()
  })
})
