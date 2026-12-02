import {
  fetchApi,
  parseApiResponse,
  type ApiResponse,
} from "@/lib/core/http-client"
import { subscribeLive } from "@/components/admin/live-socket"

type AcceptedJob = { jobId: string; status: "running" }
type JobState<T> = {
  id: string
  status: "running" | "completed"
  result?: ApiResponse<T>
}

const uncertain = (reason: string): ApiResponse<never> => ({
  ok: false,
  error: `${reason}；任务结果尚未确认，请刷新状态后再决定是否重试。`,
  outcomeUnknown: true,
})

/** 推送丢失(断线、重连间隙)时的兜底:最长隔这么久也查一次任务状态 */
export const JOB_WAIT_FALLBACK_MS = 15_000

/**
 * 等「反思数据可能变化」:订阅 reflection 主题失效(任务完成时服务端推送),
 * 兜底超时后也放行。订阅在任务受理后立刻建立并锁存,查询间隙到达的通知不会丢。
 */
function createJobWaiter() {
  let notified = false
  let wake: (() => void) | null = null
  const unsubscribe = subscribeLive(["reflection"], () => {
    notified = true
    wake?.()
  })
  const wait = (signal?: AbortSignal): Promise<boolean> => {
    if (signal?.aborted) return Promise.resolve(false)
    if (notified) {
      notified = false
      return Promise.resolve(true)
    }
    return new Promise((resolve) => {
      const finish = (ready: boolean) => {
        clearTimeout(timer)
        wake = null
        notified = false
        signal?.removeEventListener("abort", stop)
        resolve(ready)
      }
      const stop = () => finish(false)
      const timer = setTimeout(() => finish(true), JOB_WAIT_FALLBACK_MS)
      wake = () => finish(true)
      signal?.addEventListener("abort", stop, { once: true })
    })
  }
  return { wait, dispose: unsubscribe }
}

/** 只提交一次写请求,之后等推送查询已有任务;断线不重新发起升格(批量或单条)。 */
export async function runReflectionAction<T>(
  url: string,
  init: RequestInit,
  onRunning?: () => void,
  lifecycleSignal?: AbortSignal
): Promise<ApiResponse<T>> {
  const signal = lifecycleSignal ?? init.signal ?? undefined
  if (signal?.aborted) return uncertain("已停止等待任务结果")
  const headers = new Headers(init.headers)
  headers.set("Prefer", "respond-async")
  const started = await fetchApi<T | AcceptedJob>(url, {
    ...init,
    headers,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000),
  })
  if (signal?.aborted) return uncertain("已停止等待任务结果")
  if (!started.ok) return started
  const accepted = started.data as Partial<AcceptedJob> | null
  if (accepted?.status === "running" && typeof accepted.jobId !== "string")
    return uncertain("无法读取任务编号")
  if (
    !accepted ||
    typeof accepted.jobId !== "string" ||
    accepted.status !== "running"
  )
    return started as ApiResponse<T>
  onRunning?.()
  const waiter = createJobWaiter()
  try {
    return await waitForJob<T>(accepted.jobId, waiter.wait, signal)
  } finally {
    waiter.dispose()
  }
}

async function waitForJob<T>(
  jobId: string,
  wait: (signal?: AbortSignal) => Promise<boolean>,
  signal?: AbortSignal
): Promise<ApiResponse<T>> {
  const deadline = Date.now() + 3_600_000
  while (Date.now() < deadline) {
    if (!(await wait(signal))) return uncertain("已停止等待任务结果")
    const state: ApiResponse<JobState<T>> = await fetchApi<JobState<T>>(
      `/api/reflection/jobs/${encodeURIComponent(jobId)}`,
      {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
          : AbortSignal.timeout(15_000),
      }
    )
    if (!state.ok) return uncertain(state.error)
    if (!state.data || state.data.id !== jobId)
      return uncertain("无法读取任务状态")
    if (state.data.status === "running") continue
    const result = parseApiResponse<T>(state.data.result)
    if (state.data.status !== "completed" || !result)
      return uncertain("无法读取任务结果")
    return result
  }
  return uncertain("等待任务完成超时")
}
