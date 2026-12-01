import { describe, it, expect, afterEach } from "vitest"
import { bus } from "@/lib/core/bus"
import { ChannelRegistry } from "@/lib/channels/registry"
import type {
  Channel,
  ChannelCapabilities,
  ChannelId,
} from "@/lib/core/chat/types"
import type { ActionSend } from "@/lib/core/chat/events"
import type { OutboundStore, OutboxRecord } from "@/lib/core/chat/outbox"

const caps: ChannelCapabilities = {
  canNotifyOwnAdminSurface: false,
  supportsAdminCommands: false,
  supportsMemberList: false,
  supportsGroupList: false,
  supportsMediaDownload: false,
  supportsBypassPipeline: false,
}

function makeChannel(
  id: ChannelId,
  opts: {
    failStart?: boolean
    connectedBeforeFailure?: boolean
    onStart?: () => void
    onStop?: () => void
    onSend?: (a: ActionSend) => void | Promise<void>
    isBypassEnabled?: (chatId: string) => boolean
  } = {}
): Channel & { lastError?: string; setLastError: (e: string) => void } {
  let connected = false
  let lastError: string | undefined
  return {
    id,
    capabilities: caps,
    get lastError() {
      return lastError
    },
    setLastError(e: string) {
      lastError = e
    },
    async start() {
      opts.onStart?.()
      if (opts.failStart) {
        if (opts.connectedBeforeFailure) connected = true
        throw new Error(`${id}-boom`)
      }
      connected = true
    },
    async stop() {
      opts.onStop?.()
      connected = false
    },
    isConnected() {
      return connected
    },
    status() {
      return { id, connected, lastError }
    },
    async send(a: ActionSend) {
      await opts.onSend?.(a)
    },
    isBypassEnabled: opts.isBypassEnabled,
  }
}

afterEach(() => {
  bus.removeAllListeners()
})

describe("ChannelRegistry", () => {
  it("未注册 channel 的持久化失败必须带 lease token，防止旧 worker 覆盖重试", async () => {
    let marked: { id: number; token?: string | null } | undefined
    const claimed: OutboxRecord = {
      id: 7,
      deliveryKey: "delivery-7",
      action: {
        channel: "tg",
        chatId: "-100",
        text: "orphan",
        deliveryKey: "delivery-7",
      },
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-7",
      lastError: null,
    }
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => true,
      markFailed: (id, _error, _nextAttemptAt, token) => {
        marked = { id, token }
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })

    await reg.dispatch(claimed.action)

    expect(marked).toEqual({ id: 7, token: "lease-7" })
  })

  it("未注册 channel 的首次失败使用 1 秒退避", async () => {
    let nextAttemptAt = 0
    const claimed: OutboxRecord = {
      id: 70,
      deliveryKey: "delivery-70",
      action: {
        channel: "tg",
        chatId: "-100",
        text: "orphan",
        deliveryKey: "delivery-70",
      },
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-70",
      lastError: null,
    }
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => true,
      markFailed: (_id, _error, next) => {
        nextAttemptAt = next
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox, now: () => 10_000 })

    await reg.dispatch(claimed.action)

    expect(nextAttemptAt).toBe(11_000)
  })

  it("registered channel send rejection uses attempts-based exponential backoff", async () => {
    let nextAttemptAt = 0
    const claimed: OutboxRecord = {
      id: 72,
      deliveryKey: "delivery-72",
      action: {
        channel: "tg",
        chatId: "-100",
        text: "retry registered",
        deliveryKey: "delivery-72",
      },
      status: "sending",
      attempts: 3,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-72",
      lastError: null,
    }
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => true,
      markFailed: (_id, _error, next) => {
        nextAttemptAt = next
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox, now: () => 10_000 })
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          throw new Error("registered send failure")
        },
      })
    )

    await reg.dispatch(claimed.action)

    expect(nextAttemptAt).toBe(14_000)
  })

  it("registry 传给 outbox/投递事件的错误会脱敏并截断", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "redact",
      deliveryKey: "delivery-redact",
    }
    const claimed: OutboxRecord = {
      id: 75,
      deliveryKey: action.deliveryKey!,
      action,
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-redact",
      lastError: null,
    }
    const secret = "sk-ant-abcdefghijklmnopqrstuvwxyz"
    const raw = `token=${secret} ${"z".repeat(500)}`
    let persisted: string | undefined
    let recorded: string | undefined
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => true,
      markFailed: (_id, error) => {
        persisted = error
        return true
      },
      sentChunkCount: () => 0,
    }
    const onDelivery = (event: { deliveryKey: string; error?: string }) => {
      if (event.deliveryKey === action.deliveryKey) recorded = event.error
    }
    bus.on("delivery.recorded", onDelivery as never)
    const reg = new ChannelRegistry({ outbox })
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          throw new Error(raw)
        },
      })
    )

    await reg.dispatch(action)
    bus.off("delivery.recorded", onDelivery as never)

    expect(persisted).toBeDefined()
    expect(persisted).toBe(recorded)
    expect(persisted).not.toContain(secret)
    expect(persisted).toContain("[REDACTED]")
    expect(persisted!.length).toBeLessThanOrEqual(300)
  })

  it("旧 lease 的发送完成不会伪造 delivery.sent", async () => {
    const events: unknown[] = []
    const onDelivery = (e: unknown) => events.push(e)
    bus.on("delivery.recorded", onDelivery as never)
    const claimed: OutboxRecord = {
      id: 8,
      deliveryKey: "delivery-8",
      action: {
        channel: "qq",
        chatId: "1",
        text: "stale",
        deliveryKey: "delivery-8",
      },
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-8",
      lastError: null,
    }
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => false,
      markFailed: () => false,
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(makeChannel("qq"))

    await reg.dispatch(claimed.action)

    bus.off("delivery.recorded", onDelivery as never)
    expect(events).toHaveLength(0)
  })

  it("retryDue 发送成功/失败都沿用 lease token，旧 lease 写入失败时不记 delivery", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "retry",
      deliveryKey: "delivery-retry",
      resolutionKey: "resolution-retry",
    }
    const makeRecord = (id: number, token: string): OutboxRecord => ({
      id,
      deliveryKey: action.deliveryKey!,
      action,
      status: "sending",
      attempts: 2,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: token,
      lastError: null,
    })

    const sent: { id: number; token?: string | null }[] = []
    const sentOutbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [makeRecord(11, "lease-success")],
      markSent: (id, _at, token) => {
        sent.push({ id, token })
        return true
      },
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const successful = new ChannelRegistry({ outbox: sentOutbox })
    const sends: ActionSend[] = []
    successful.register(
      makeChannel("tg", {
        onSend: (a) => {
          sends.push(a)
        },
      })
    )
    const successEvents: unknown[] = []
    const onSuccess = (e: unknown) => successEvents.push(e)
    bus.on("delivery.recorded", onSuccess as never)
    await (
      successful as unknown as { retryDue: () => Promise<void> }
    ).retryDue()
    bus.off("delivery.recorded", onSuccess as never)

    expect(sends).toEqual([action])
    expect(sent).toEqual([{ id: 11, token: "lease-success" }])
    expect(successEvents).toEqual([
      expect.objectContaining({
        deliveryKey: action.deliveryKey,
        status: "sent",
      }),
    ])

    const failed: { id: number; token?: string | null }[] = []
    const failedOutbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [makeRecord(12, "lease-failure")],
      markSent: () => true,
      markFailed: (id, _error, _nextAttemptAt, token) => {
        failed.push({ id, token })
        return true
      },
      sentChunkCount: () => 0,
    }
    const failing = new ChannelRegistry({ outbox: failedOutbox })
    failing.register(
      makeChannel("tg", {
        onSend: () => {
          throw new Error("temporary send failure")
        },
      })
    )
    const failureEvents: unknown[] = []
    const onFailure = (e: unknown) => failureEvents.push(e)
    bus.on("delivery.recorded", onFailure as never)
    await (failing as unknown as { retryDue: () => Promise<void> }).retryDue()
    bus.off("delivery.recorded", onFailure as never)

    expect(failed).toEqual([{ id: 12, token: "lease-failure" }])
    expect(failureEvents).toEqual([
      expect.objectContaining({
        deliveryKey: action.deliveryKey,
        status: "failed",
        error: "temporary send failure",
      }),
    ])

    const staleEvents: unknown[] = []
    const onStale = (e: unknown) => staleEvents.push(e)
    bus.on("delivery.recorded", onStale as never)
    const staleOutbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [makeRecord(13, "lease-stale")],
      markSent: (id, _at, token) => {
        sent.push({ id, token })
        return false
      },
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const stale = new ChannelRegistry({ outbox: staleOutbox })
    stale.register(makeChannel("tg"))
    await (stale as unknown as { retryDue: () => Promise<void> }).retryDue()
    bus.off("delivery.recorded", onStale as never)

    expect(sent).toContainEqual({ id: 13, token: "lease-stale" })
    expect(staleEvents).toHaveLength(0)
  })

  it("retryDue 未注册 channel 按 attempts 使用指数退避", async () => {
    let nextAttemptAt = 0
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "retry orphan",
      deliveryKey: "delivery-orphan-retry",
    }
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [
        {
          id: 71,
          deliveryKey: action.deliveryKey!,
          action,
          status: "sending",
          attempts: 3,
          nextAttemptAt: 5_000,
          leaseUntil: 35_000,
          claimToken: "lease-71",
          lastError: null,
        },
      ],
      markSent: () => true,
      markFailed: (_id, _error, next) => {
        nextAttemptAt = next
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox, now: () => 5_000 })

    await (reg as unknown as { retryDue: () => Promise<void> }).retryDue()

    expect(nextAttemptAt).toBe(9_000)
  })

  it("retryDue 每轮只 claim 一条,慢发送不会让同批后续 lease 过期", async () => {
    let now = 0
    const records: OutboxRecord[] = [1, 2, 3].map((id) => ({
      id,
      deliveryKey: `slow-${id}`,
      action: {
        channel: "tg",
        chatId: String(id),
        text: `slow-${id}`,
        deliveryKey: `slow-${id}`,
      },
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: `lease-${id}`,
      lastError: null,
    }))
    const pending = [...records]
    const claimLimits: number[] = []
    const leaseUntil = new Map<number, number>()
    const expiredSends: number[] = []
    const sent: number[] = []
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: (limit, at) => {
        claimLimits.push(limit)
        const batch = pending.splice(0, limit)
        for (const record of batch) leaseUntil.set(record.id, at + 30_000)
        return batch
      },
      markSent: () => true,
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox, now: () => now })
    reg.register(
      makeChannel("tg", {
        onSend: async (action) => {
          const id = Number(action.chatId)
          if (now >= (leaseUntil.get(id) ?? 0)) expiredSends.push(id)
          sent.push(id)
          // A slow API call; a batch claimed at t=0 would make row 3 stale.
          now += 20_000
        },
      })
    )

    const retry = (reg as unknown as { retryDue: () => Promise<void> }).retryDue
    await retry.call(reg)
    await retry.call(reg)
    await retry.call(reg)

    expect(claimLimits).toEqual([1, 1, 1])
    expect(sent).toEqual([1, 2, 3])
    expect(expiredSends).toEqual([])
  })

  it("retryDue 发送失败进入统一 operational error 事件", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "retry error",
      deliveryKey: "delivery-retry-error",
      userVisibleOnFailure: true,
    }
    const errors: { scope: string; userVisible?: boolean }[] = []
    const onError = (event: { scope: string; userVisible?: boolean }) =>
      errors.push(event)
    bus.on("error.occurred", onError as never)
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [
        {
          id: 73,
          deliveryKey: action.deliveryKey!,
          action,
          status: "sending",
          attempts: 1,
          nextAttemptAt: 0,
          leaseUntil: 30_000,
          claimToken: "lease-73",
          lastError: null,
        },
      ],
      markSent: () => true,
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          throw new Error("retry send failed")
        },
      })
    )

    await (reg as unknown as { retryDue: () => Promise<void> }).retryDue()
    bus.off("error.occurred", onError as never)

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: "channel.tg.retry",
          userVisible: false,
        }),
      ])
    )
  })

  it("stopAll 排空进行中的 retry，并阻止旧代际写回 outbox", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "drain retry",
      deliveryKey: "delivery-drain-retry",
    }
    const record: OutboxRecord = {
      id: 76,
      deliveryKey: action.deliveryKey!,
      action,
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-drain-retry",
      lastError: null,
    }
    let claims = 0
    let marked = 0
    let stopped = 0
    let releaseSend!: () => void
    let sendStarted!: () => void
    const started = new Promise<void>((resolve) => {
      sendStarted = resolve
    })
    const sendRelease = new Promise<void>((resolve) => {
      releaseSend = resolve
    })
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => {
        claims++
        return claims === 1 ? [record] : []
      },
      markSent: () => {
        marked++
        return true
      },
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(
      makeChannel("tg", {
        onStop: () => stopped++,
        onSend: async () => {
          sendStarted()
          await sendRelease
        },
      })
    )

    const retry = (reg as unknown as { retryDue: () => Promise<void> }).retryDue
    const retryPromise = retry.call(reg)
    await started
    let stopResolved = false
    const stopPromise = reg.stopAll().then(() => {
      stopResolved = true
    })
    await Promise.resolve()
    expect(stopResolved).toBe(false)

    releaseSend()
    await Promise.all([retryPromise, stopPromise])

    expect(marked).toBe(0)
    expect(stopped).toBe(1)
    await retry.call(reg)
    expect(claims).toBe(1)
  })

  it("stopAll 对卡住的 retry 有界返回并保留 sending lease", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "stuck retry",
      deliveryKey: "delivery-stuck-retry",
    }
    let sendStarted!: () => void
    const started = new Promise<void>((resolve) => {
      sendStarted = resolve
    })
    let releaseSend!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseSend = resolve
    })
    let marked = 0
    let failed = 0
    const errors: string[] = []
    const onError = (event: { scope: string }) => errors.push(event.scope)
    bus.on("error.occurred", onError as never)
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [
        {
          id: 80,
          deliveryKey: action.deliveryKey!,
          action,
          status: "sending",
          attempts: 1,
          nextAttemptAt: 0,
          leaseUntil: 30_000,
          claimToken: "lease-80",
          lastError: null,
        },
      ],
      markSent: () => {
        marked++
        return true
      },
      markFailed: () => {
        failed++
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox, stopTimeoutMs: 10 })
    reg.register(
      makeChannel("tg", {
        onSend: async () => {
          sendStarted()
          await gate
        },
      })
    )

    const retry = (reg as unknown as { retryDue: () => Promise<void> }).retryDue
    const retryPromise = retry.call(reg)
    await started
    await reg.stopAll()

    expect(errors).toContain("outbox.retry.stop-timeout")
    expect(marked).toBe(0)
    expect(failed).toBe(0)

    // Release the late transport completion so the guarded old generation can
    // settle without writing to the outbox after stop.
    releaseSend()
    await retryPromise
    bus.off("error.occurred", onError as never)
  })

  it("retryDue 持久化失败也进入统一 operational error 事件", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "retry persistence error",
      deliveryKey: "delivery-retry-persist-error",
    }
    const errors: { scope: string; userVisible?: boolean }[] = []
    const onError = (event: { scope: string; userVisible?: boolean }) =>
      errors.push(event)
    bus.on("error.occurred", onError as never)
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [
        {
          id: 74,
          deliveryKey: action.deliveryKey!,
          action,
          status: "sending",
          attempts: 1,
          nextAttemptAt: 0,
          leaseUntil: 30_000,
          claimToken: "lease-74",
          lastError: null,
        },
      ],
      markSent: () => {
        throw new Error("retry persistence failed")
      },
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(makeChannel("tg"))

    await (reg as unknown as { retryDue: () => Promise<void> }).retryDue()
    bus.off("error.occurred", onError as never)

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: "outbox.persist",
          userVisible: false,
        }),
      ])
    )
  })

  it("transport 成功后 markSent 失败归 outbox.persist 且不标 failed", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "persist after send",
      deliveryKey: "delivery-mark-sent-throws",
    }
    const claimed: OutboxRecord = {
      id: 77,
      deliveryKey: action.deliveryKey!,
      action,
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-77",
      lastError: null,
    }
    let sends = 0
    let failed = 0
    const errors: string[] = []
    const onError = (event: { scope: string }) => errors.push(event.scope)
    bus.on("error.occurred", onError as never)
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => {
        throw new Error("markSent unavailable")
      },
      markFailed: () => {
        failed++
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          sends++
        },
      })
    )

    await reg.dispatch(action)
    bus.off("error.occurred", onError as never)

    expect(sends).toBe(1)
    expect(failed).toBe(0)
    expect(errors).toContain("outbox.persist")
    expect(errors).not.toContain("channel.tg.send")
  })

  it("transport 成功后 delivery observer 持久化失败归 outbox.persist", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "observer persistence",
      deliveryKey: "delivery-observer-throws",
    }
    const claimed: OutboxRecord = {
      id: 78,
      deliveryKey: action.deliveryKey!,
      action,
      status: "sending",
      attempts: 1,
      nextAttemptAt: 0,
      leaseUntil: 30_000,
      claimToken: "lease-78",
      lastError: null,
    }
    let sends = 0
    const errors: string[] = []
    const onError = (event: { scope: string }) => errors.push(event.scope)
    const onDelivery = () => {
      throw new Error("delivery recorder unavailable")
    }
    bus.on("error.occurred", onError as never)
    bus.on("delivery.recorded", onDelivery as never)
    const outbox: OutboundStore = {
      enqueueAndClaim: () => claimed,
      claimDue: () => [],
      markSent: () => true,
      markFailed: () => true,
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          sends++
        },
      })
    )

    await reg.dispatch(action)
    bus.off("delivery.recorded", onDelivery as never)
    bus.off("error.occurred", onError as never)

    expect(sends).toBe(1)
    expect(errors).toContain("outbox.persist")
    expect(errors).not.toContain("channel.tg.send")
  })

  it("retry transport 成功后 markSent 失败不进入 failed/二次发送", async () => {
    const action: ActionSend = {
      channel: "tg",
      chatId: "-100",
      text: "retry persist after send",
      deliveryKey: "delivery-retry-mark-sent-throws",
    }
    let sends = 0
    let failed = 0
    const errors: string[] = []
    const onError = (event: { scope: string }) => errors.push(event.scope)
    bus.on("error.occurred", onError as never)
    const outbox: OutboundStore = {
      enqueueAndClaim: () => null,
      claimDue: () => [
        {
          id: 79,
          deliveryKey: action.deliveryKey!,
          action,
          status: "sending",
          attempts: 2,
          nextAttemptAt: 0,
          leaseUntil: 30_000,
          claimToken: "lease-79",
          lastError: null,
        },
      ],
      markSent: () => {
        throw new Error("retry markSent unavailable")
      },
      markFailed: () => {
        failed++
        return true
      },
      sentChunkCount: () => 0,
    }
    const reg = new ChannelRegistry({ outbox })
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          sends++
        },
      })
    )

    await (reg as unknown as { retryDue: () => Promise<void> }).retryDue()
    bus.off("error.occurred", onError as never)

    expect(sends).toBe(1)
    expect(failed).toBe(0)
    expect(errors).toContain("outbox.persist")
    expect(errors).not.toContain("channel.tg.retry")
  })

  it("register + get", () => {
    const reg = new ChannelRegistry()
    const qq = makeChannel("qq")
    reg.register(qq)
    expect(reg.get("qq")).toBe(qq)
    expect(reg.get("tg")).toBeUndefined()
  })

  it("startAll 并行启动所有通道", async () => {
    const reg = new ChannelRegistry()
    const order: string[] = []
    reg.register(makeChannel("qq", { onStart: () => order.push("qq") }))
    reg.register(makeChannel("tg", { onStart: () => order.push("tg") }))
    const results = await reg.startAll()
    expect(results.every((r) => r.status === "fulfilled")).toBe(true)
    expect(order.sort()).toEqual(["qq", "tg"])
    expect(reg.get("qq")!.isConnected()).toBe(true)
    expect(reg.get("tg")!.isConnected()).toBe(true)
    await reg.stopAll()
  })

  it("startAll 单通道失败不阻断其它,记 lastError", async () => {
    const reg = new ChannelRegistry()
    const qq = makeChannel("qq", { failStart: true })
    const tg = makeChannel("tg")
    reg.register(qq)
    reg.register(tg)
    const results = await reg.startAll()
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1)
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    expect(qq.lastError).toContain("qq-boom")
    expect(tg.isConnected()).toBe(true)
    expect(qq.isConnected()).toBe(false)
    await reg.stopAll()
  })

  it("通道启动失败即使短暂 connected 也保留 startError", async () => {
    const reg = new ChannelRegistry()
    const tg = makeChannel("tg", {
      failStart: true,
      connectedBeforeFailure: true,
    })
    reg.register(tg)

    await reg.startAll()

    expect(reg.status()).toEqual([
      { id: "tg", connected: true, lastError: "tg-boom" },
    ])
    await reg.stopAll()
  })

  it("startAll 通道失败发出统一 error.occurred 事件", async () => {
    const errors: { scope: string; channel?: string; userVisible?: boolean }[] =
      []
    const onError = (event: {
      scope: string
      channel?: string
      userVisible?: boolean
    }) =>
      errors.push({
        scope: event.scope,
        channel: event.channel,
        userVisible: event.userVisible,
      })
    bus.on("error.occurred", onError as never)
    const reg = new ChannelRegistry()
    reg.register(makeChannel("tg", { failStart: true }))

    await reg.startAll()
    bus.off("error.occurred", onError as never)

    expect(errors).toEqual([
      { scope: "channel.tg.start", channel: "tg", userVisible: false },
    ])
    await reg.stopAll()
  })

  it("error.occurred observer 抛错不会逃逸 startAll", async () => {
    bus.on("error.occurred", () => {
      throw new Error("observer boom")
    })
    const reg = new ChannelRegistry()
    reg.register(makeChannel("tg", { failStart: true }))

    await expect(reg.startAll()).resolves.toHaveLength(1)
    await reg.stopAll()
  })

  it("stopAll 停止并清空", async () => {
    const reg = new ChannelRegistry()
    let stopped = 0
    reg.register(makeChannel("qq", { onStop: () => stopped++ }))
    await reg.startAll()
    await reg.stopAll()
    expect(stopped).toBe(1)
    expect(reg.get("qq")).toBeUndefined()
    expect(reg.status()).toEqual([])
  })

  it("status 汇总各通道", async () => {
    const reg = new ChannelRegistry()
    reg.register(makeChannel("qq"))
    await reg.startAll()
    const st = reg.status()
    expect(st).toEqual([{ id: "qq", connected: true, lastError: undefined }])
    await reg.stopAll()
  })

  it("status 隔离单个通道异常并返回断开状态", () => {
    const errors: { scope: string; userVisible?: boolean }[] = []
    const onError = (event: { scope: string; userVisible?: boolean }) =>
      errors.push(event)
    bus.on("error.occurred", onError as never)
    const broken = makeChannel("tg")
    broken.status = () => {
      throw new Error("status exploded")
    }
    const reg = new ChannelRegistry()
    reg.register(broken)
    reg.register(makeChannel("qq"))

    expect(reg.status()).toEqual([
      { id: "tg", connected: false, lastError: "status exploded" },
      { id: "qq", connected: false, lastError: undefined },
    ])
    bus.off("error.occurred", onError as never)
    expect(errors).toEqual([
      expect.objectContaining({
        scope: "channel.tg.status",
        userVisible: false,
      }),
    ])
  })

  it("action.send 经 registry 路由到匹配 channel.send", async () => {
    const reg = new ChannelRegistry()
    const sent: ActionSend[] = []
    reg.register(
      makeChannel("qq", {
        onSend: (a) => {
          sent.push(a)
        },
      })
    )
    reg.register(
      makeChannel("tg", {
        onSend: () => {
          throw new Error("tg should not receive qq action")
        },
      })
    )
    await reg.startAll()

    bus.emit("action.send", {
      channel: "qq",
      chatId: "1",
      text: "hello",
      replyToId: "9",
    })
    // dispatch 是 async void
    await new Promise((r) => setTimeout(r, 20))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      channel: "qq",
      chatId: "1",
      text: "hello",
      replyToId: "9",
    })
    await reg.stopAll()
  })

  it("未注册 channel 的 action.send → error.occurred(channel.unregistered)，不静默", async () => {
    const reg = new ChannelRegistry()
    reg.register(makeChannel("qq"))
    await reg.startAll()

    const err = new Promise<{ scope: string; channel?: string }>((res) =>
      bus.once("error.occurred", (e) =>
        res(e as { scope: string; channel?: string })
      )
    )
    bus.emit("action.send", {
      channel: "tg",
      chatId: "-100",
      text: "orphan",
    })
    const e = await err
    expect(e.scope).toBe("channel.unregistered")
    expect(e.channel).toBe("tg")
    await reg.stopAll()
  })

  it("stopAll 后 action.send 不再分发到已清通道", async () => {
    const reg = new ChannelRegistry()
    let n = 0
    reg.register(
      makeChannel("qq", {
        onSend: () => {
          n++
        },
      })
    )
    await reg.startAll()
    await reg.stopAll()
    bus.emit("action.send", { channel: "qq", chatId: "1", text: "x" })
    await new Promise((r) => setTimeout(r, 20))
    expect(n).toBe(0)
  })

  it("isBypassEnabled 委托 channel；未实现则 true", () => {
    const reg = new ChannelRegistry()
    reg.register(
      makeChannel("tg", {
        isBypassEnabled: (chatId) => chatId !== "blocked",
      })
    )
    reg.register(makeChannel("qq"))
    expect(reg.isBypassEnabled("tg", "ok")).toBe(true)
    expect(reg.isBypassEnabled("tg", "blocked")).toBe(false)
    expect(reg.isBypassEnabled("qq", "any")).toBe(true)
    const empty = new ChannelRegistry()
    expect(empty.isBypassEnabled("qq", "x")).toBe(true)
    expect(empty.isBypassEnabled("tg", "x")).toBe(true)
  })
})
