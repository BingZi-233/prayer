import type { Repo } from "../core/db/repo"
import { bus } from "../core/bus"
import { logger } from "../core/logger"

/** 内存期望块数缓存上限：防止异常未闭环投递在长生命周期进程内无界驻留。 */
const MAX_EXPECTED_CACHE = 2048

function observerFailure(scope: string, err: unknown): void {
  logger.error(
    `[delivery-recorder] ${scope} failed: ${
      err instanceof Error ? err.message : String(err)
    }`,
    { scope, raw: err instanceof Error ? err.stack : String(err) }
  )
}

export function registerDeliveryRecorder(repo: Repo): () => void {
  const expected = new Map<string, number>()

  const rememberExpected = (key: string, count: number) => {
    if (expected.has(key)) expected.delete(key)
    expected.set(key, count)
    while (expected.size > MAX_EXPECTED_CACHE) {
      const oldest = expected.keys().next().value
      if (oldest === undefined) break
      expected.delete(oldest)
    }
  }

  const plan = (e: { resolutionKey?: string; chunkCount: number }) => {
    if (!e.resolutionKey) return
    try {
      rememberExpected(e.resolutionKey, e.chunkCount)
      // The plan can arrive before resolution.recorded creates its row.
      repo.planDelivery(e.resolutionKey, e.chunkCount)
    } catch (err) {
      observerFailure("delivery.planned", err)
    }
  }
  const onResolution = (e: {
    resolutionKey?: string
    deliveryExpected?: number
  }) => {
    if (!e.resolutionKey) return
    try {
      const chunkCount = e.deliveryExpected ?? expected.get(e.resolutionKey)
      if (chunkCount != null) {
        repo.planDelivery(e.resolutionKey, chunkCount)
        const sent = repo.outbox.sentChunkCount(e.resolutionKey)
        if (sent >= chunkCount) {
          repo.markDelivery(
            e.resolutionKey,
            "sent",
            undefined,
            Date.now(),
            sent
          )
          expected.delete(e.resolutionKey)
        }
      }
    } catch (err) {
      observerFailure("resolution.recorded", err)
    }
  }
  const on = (e: {
    deliveryKey: string
    resolutionKey?: string
    status: "sent" | "failed"
    error?: string
    at: number
  }) => {
    if (!e.resolutionKey) return
    try {
      const count = repo.outbox.sentChunkCount(e.resolutionKey)
      const want =
        expected.get(e.resolutionKey) ??
        repo.deliveryExpected(e.resolutionKey) ??
        1
      if (e.status === "sent") {
        const done = count >= want
        repo.markDelivery(
          e.resolutionKey,
          done ? "sent" : "pending",
          undefined,
          e.at,
          count
        )
        if (done) expected.delete(e.resolutionKey)
      } else {
        repo.markDelivery(e.resolutionKey, "failed", e.error, e.at, count)
      }
    } catch (err) {
      observerFailure("delivery.recorded", err)
    }
  }
  bus.on("delivery.planned", plan)
  bus.on("resolution.recorded", onResolution)
  bus.on("delivery.recorded", on)
  return () => {
    bus.off("delivery.planned", plan)
    bus.off("resolution.recorded", onResolution)
    bus.off("delivery.recorded", on)
    expected.clear()
  }
}

export function recordDelivery(
  repo: Repo,
  event: {
    deliveryKey: string
    resolutionKey?: string
    status: "sent" | "failed"
    error?: string
    at: number
  }
): void {
  if (!event.resolutionKey) return
  const n = repo.outbox.sentChunkCount(event.resolutionKey)
  const expected = repo.deliveryExpected(event.resolutionKey) ?? 1
  const status =
    event.status === "sent" && n < expected ? "pending" : event.status
  repo.transaction(() => {
    repo.statistics.markDelivery(
      event.resolutionKey!,
      status,
      event.error,
      event.at,
      n
    )
  })
}
