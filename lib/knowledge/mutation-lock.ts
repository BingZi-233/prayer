import { makeSerialQueue, type SerialQueueState } from "../core/concurrency.ts"

/**
 * 进程内串行化知识库文件系统与索引的 mutation。
 *
 * 管理路由和 ingest CLI 可能被不同的 Next/Node 模块图加载，
 * 所以队列挂在 globalThis 上，而不是模块级单例。
 * 这把锁只覆盖本进程；多进程部署仍需外部锁或单一写者。
 */
const root = globalThis as typeof globalThis & {
  __prayerKbMutationState?: SerialQueueState
}

const state =
  root.__prayerKbMutationState ??
  (root.__prayerKbMutationState = { queue: Promise.resolve() })

const serialize = makeSerialQueue(state)

export function withKbMutationLock<T>(fn: () => Promise<T>): Promise<T> {
  return serialize(fn)
}
