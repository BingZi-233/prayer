export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (limit <= 0) throw new RangeError("limit must be positive")
  const results = new Array<R>(items.length)
  let next = 0
  async function worker() {
    while (true) {
      const index = next++
      if (index >= items.length) return
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  )
  return results
}

/**
 * 进程内串行队列工厂。
 *
 * 失败的前一个任务被吞掉，后一个仍执行；用独立 Promise 的 resolve
 * 作为锁释放，避免 then 链把后继绑死在失败态上。可传入共享 state，
 * 让不同模块图挂到同一把锁（例如 globalThis 上的单例）。
 */
export type SerialQueueState = { queue: Promise<void> }

export function makeSerialQueue(
  state: SerialQueueState = { queue: Promise.resolve() }
): <T>(fn: () => Promise<T>) => Promise<T> {
  return function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const previous = state.queue
    let release!: () => void
    state.queue = new Promise<void>((resolve) => {
      release = resolve
    })
    return previous
      .catch(() => undefined)
      .then(fn)
      .finally(() => release())
  }
}
