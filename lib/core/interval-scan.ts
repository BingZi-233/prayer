/**
 * 后台定时扫描骨架:setInterval + 防重入 + 错误回调 + teardown。
 * 启动时不立即跑一轮;timer 不 unref。间隔下限与错误 scope 由调用方负责。
 */
export function startIntervalScan(opts: {
  intervalMs: number
  scan: () => Promise<void>
  onError: (err: unknown) => void
  /** 每轮结束后调用(成功或失败),在释放 running 之后。 */
  onSettled?: () => void
}): () => void {
  const { intervalMs, scan, onError, onSettled } = opts
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void scan()
      .catch(onError)
      .finally(() => {
        running = false
        onSettled?.()
      })
  }, intervalMs)
  return () => clearInterval(timer)
}
