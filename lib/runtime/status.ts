import type { ChannelId, ChannelStatus } from "../core/chat/types"
import { redactSensitive } from "../core/log-context"

export type RuntimeState =
  "stopped" | "starting" | "running" | "degraded" | "error"

export interface RuntimeStatus {
  state: RuntimeState
  /** 运行管线已装配且所有必要通道当前可用。 */
  ready: boolean
  sessionCount: number
  handoffQueue: number
  lastError?: string
  bootedAt?: number
  /** 停机为空数组；启动失败为 failureChannels 快照。 */
  channels: ChannelStatus[]
}

export interface RuntimeReadiness {
  ready: boolean
  state: RuntimeState
  /** 由凭据、启用会话、管理面和实际注册通道汇总出的必要通道。 */
  requiredChannels: ChannelId[]
  /** 尚未启动、未连接或带错误的必要通道。 */
  unavailableChannels: ChannelStatus[]
  channels: ChannelStatus[]
  lastError?: string
}

/**
 * 状态接口给管理 API 共用：只有明确的启动错误才算本次应用失败。
 * 通道刚启动、尚在建立长连接时会短暂 degraded 但没有 lastError，不能把
 * 这种异步连接窗口误报成配置写入失败；/health/ready 会继续返回 503。
 */
export function runtimeFailureMessage(
  status: Pick<RuntimeStatus, "state" | "lastError">
): string | undefined {
  if (status.state === "error") return status.lastError ?? "运行时启动失败"
  if (status.state === "degraded" && status.lastError) return status.lastError
  return undefined
}

export function requiredChannelIds(
  requiredChannels: ChannelId[],
  failureRequiredChannels: ChannelId[]
): ChannelId[] {
  return requiredChannels.length > 0
    ? requiredChannels
    : failureRequiredChannels
}

export function isRuntimeReady(input: {
  state: RuntimeState
  channels: ChannelStatus[]
  requiredChannels: ChannelId[]
  failureRequiredChannels: ChannelId[]
}): boolean {
  if (input.state !== "running") return false
  const byId = new Map(input.channels.map((channel) => [channel.id, channel]))
  const required = requiredChannelIds(
    input.requiredChannels,
    input.failureRequiredChannels
  )
  return required.every((id) => {
    const channel = byId.get(id)
    return !!channel && channel.connected && !channel.lastError
  })
}

/**
 * QQ/TG 的 start() 会先启动后台连接循环再返回，因此 Promise fulfilled
 * 只代表“启动已受理”，不代表通道已经可用。对外状态必须跟实时连接态走，
 * 否则 readiness 已经 503 时管理面仍会误报 running。
 */
export function effectiveRuntimeState(
  state: RuntimeState,
  ready: boolean
): RuntimeState {
  return state === "running" && !ready ? "degraded" : state
}

export function collectUnavailableChannels(
  channels: ChannelStatus[],
  required: ChannelId[]
): ChannelStatus[] {
  const byId = new Map(channels.map((channel) => [channel.id, channel]))
  return required
    .map(
      (id) =>
        byId.get(id) ?? {
          id,
          connected: false,
          lastError: "channel not registered (missing credentials or adapter)",
        }
    )
    .filter((channel) => !channel.connected || !!channel.lastError)
}

export function sanitizeDiagnostic(value?: string): string | undefined {
  return value == null ? undefined : redactSensitive(value).slice(0, 500)
}

export function sanitizeChannelStatus(status: ChannelStatus): ChannelStatus {
  return {
    ...status,
    lastError: sanitizeDiagnostic(status.lastError),
    detail: sanitizeDiagnostic(status.detail),
  }
}

export function buildRuntimeStatus(input: {
  state: RuntimeState
  channels: ChannelStatus[]
  requiredChannels: ChannelId[]
  failureRequiredChannels: ChannelId[]
  sessionCount: number
  handoffQueue: number
  lastError?: string
  bootedAt?: number
}): RuntimeStatus {
  const ready = isRuntimeReady(input)
  return {
    state: effectiveRuntimeState(input.state, ready),
    ready,
    sessionCount: input.sessionCount,
    handoffQueue: input.handoffQueue,
    lastError: sanitizeDiagnostic(input.lastError),
    bootedAt: input.bootedAt,
    channels: input.channels.map(sanitizeChannelStatus),
  }
}

export function buildRuntimeReadiness(input: {
  state: RuntimeState
  channels: ChannelStatus[]
  requiredChannels: ChannelId[]
  failureRequiredChannels: ChannelId[]
  lastError?: string
}): RuntimeReadiness {
  const required = requiredChannelIds(
    input.requiredChannels,
    input.failureRequiredChannels
  )
  const ready = isRuntimeReady(input)
  return {
    ready,
    state: effectiveRuntimeState(input.state, ready),
    requiredChannels: [...required],
    unavailableChannels: collectUnavailableChannels(
      input.channels,
      required
    ).map(sanitizeChannelStatus),
    channels: input.channels.map(sanitizeChannelStatus),
    lastError: sanitizeDiagnostic(input.lastError),
  }
}
