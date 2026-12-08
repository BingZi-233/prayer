import { bus } from "../core/bus"
import type { ActionSend, EventMap } from "../core/chat/events"
import { redactDiagnostic } from "../core/log-context"
import type { OutboundStore, OutboxRecord } from "../core/chat/outbox"

export type OutboxFailureLog = (
  action: Pick<ActionSend, "channel" | "chatId">,
  err: unknown,
  scope: string
) => void

export function retryDelayMs(attempts: number): number {
  return Math.min(60000, 1000 * Math.pow(2, Math.max(0, attempts - 1)))
}

/**
 * 判定通道发送异常是否为不可恢复的永久性拒收(如机器人被移出群聊、会话不存在、无权限、参数永久非法)。
 * 命中后立即标记死信(deadAt)，避免每分钟重撞平台接口造成封控与日志风暴。
 */
export function isPermanentDeliveryError(error: string): boolean {
  return /\b(chat not found|bot was kicked|bot was blocked|user is deactivated|have no rights to send|not enough rights|group_id not found|invalid openid)\b/i.test(
    error
  )
}

export function recordDelivery(
  now: () => number,
  action: Pick<
    ActionSend,
    "channel" | "chatId" | "deliveryKey" | "resolutionKey"
  >,
  status: EventMap["delivery.recorded"]["status"],
  error: string | undefined,
  logOutboxFailure: OutboxFailureLog
): void {
  const event: EventMap["delivery.recorded"] = {
    deliveryKey: action.deliveryKey!,
    resolutionKey: action.resolutionKey,
    status,
    at: now(),
  }
  if (error !== undefined) event.error = redactDiagnostic(error)
  try {
    bus.emit("delivery.recorded", event)
  } catch (observerError) {
    // A delivery observer is persistence/telemetry after transport. Keep
    // transport authoritative and classify observer failure accordingly.
    logOutboxFailure(action, observerError, "outbox.persist")
  }
}

export function failDelivery(
  outbox: OutboundStore | undefined,
  now: () => number,
  record: Pick<OutboxRecord, "id" | "attempts" | "claimToken">,
  action: ActionSend,
  error: string,
  logOutboxFailure: OutboxFailureLog
): void {
  const safeError = redactDiagnostic(error)
  const ts = now()
  const deadAt = isPermanentDeliveryError(error) ? ts : undefined
  const marked = outbox?.markFailed(
    record.id,
    safeError,
    ts + retryDelayMs(record.attempts),
    record.claimToken,
    deadAt !== undefined ? { deadAt } : undefined
  )
  if (marked) recordDelivery(now, action, "failed", safeError, logOutboxFailure)
}

export function persistFailedDelivery(
  outbox: OutboundStore | undefined,
  now: () => number,
  record: Pick<OutboxRecord, "id" | "attempts" | "claimToken">,
  action: ActionSend,
  error: string,
  logOutboxFailure: OutboxFailureLog
): void {
  try {
    failDelivery(outbox, now, record, action, error, logOutboxFailure)
  } catch (persistError) {
    logOutboxFailure(action, persistError, "outbox.persist")
  }
}
