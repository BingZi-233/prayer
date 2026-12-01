/**
 * 进程内串行队列工厂。
 *
 * Runtime 需要两份互不合并的队列：
 * - 管理 API 的全局 mutation 队列（挂 globalThis，跨 Next server bundle 共享）
 * - RuntimeManager 实例级生命周期队列（测试/多实例）
 *
 * 算法与抽出前逐字相同：失败的前一个任务被吞掉，后一个仍执行；
 * 用独立 Promise 的 resolve 作为锁释放，避免 then 链把后继绑死在失败态上。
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
