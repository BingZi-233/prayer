/**
 * Outbox 重试循环的世代 / 在途 / 定时器。
 * ChannelRegistry.stopAll 调 stop() 拿到 in-flight 再 waitForSettled 排空。
 */
export class OutboxRetryLoop {
  private timer?: ReturnType<typeof setInterval>
  private generation = 0
  private stopping = false
  private inFlight = new Set<Promise<void>>()

  /** startAll 开头：允许新一轮 retry。不重置 generation。 */
  resume(): void {
    this.stopping = false
  }

  ensureTimer(intervalMs: number, tick: () => void): void {
    if (!this.timer) this.timer = setInterval(tick, intervalMs)
  }

  /**
   * 停止调度并抬世代。返回当前 in-flight，供调用方有界排空。
   * 旧定时器回调 / 旧代际 retryDueForGeneration 看到 generation 不匹配即 return。
   */
  stop(): Promise<void>[] {
    this.stopping = true
    this.generation++
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = undefined
    }
    return [...this.inFlight]
  }

  isLive(generation: number): boolean {
    return !this.stopping && generation === this.generation
  }

  run(worker: (generation: number) => Promise<void>): Promise<void> {
    const generation = this.generation
    const work = worker(generation)
    this.inFlight.add(work)
    work.then(
      () => this.inFlight.delete(work),
      () => this.inFlight.delete(work)
    )
    return work
  }
}
