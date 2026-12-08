import { fetchApi } from "@/lib/core/http-client"

export function commitIfMounted<T>(
  value: T,
  isMounted: () => boolean,
  commit: (value: T) => void
): boolean {
  if (!isMounted()) return false
  commit(value)
  return true
}

export function createInFlightLoader<T>(load: () => T | Promise<T>) {
  let inFlight: Promise<T> | null = null
  return () => {
    if (inFlight) return inFlight
    inFlight = Promise.resolve()
      .then(load)
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }
}

export function createMountedInFlightLoader<T>(
  load: () => T | Promise<T>,
  isMounted: () => boolean,
  commit: (value: T) => void
) {
  const shared = createInFlightLoader(load)
  return () =>
    shared().then((value) => {
      commitIfMounted(value, isMounted, commit)
      return value
    })
}

export async function refreshAfterAction<T>(
  response: { ok: boolean; [key: string]: unknown },
  loadSessions: () => Promise<T>
): Promise<T | null> {
  if (!response.ok) return null
  return loadSessions()
}

export type SessionAction =
  "reset_all" | "reset" | "start_handoff" | "resume_handoff"

export type SessionActionResponse = {
  ok: boolean
  data?: { reset?: number; handedOff?: number; resumed?: number }
  error?: string
  [key: string]: unknown
}

export async function postSessionAction<T>(
  action: SessionAction,
  key: string | undefined,
  loadSessions: () => Promise<T>,
  fetcher?: (
    input: string,
    init: RequestInit
  ) => Promise<{
    json(): Promise<SessionActionResponse>
  }>
): Promise<{
  response: SessionActionResponse
  refreshed: T | null
}> {
  const body = key === undefined ? { action } : { action, key }
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }
  const response: SessionActionResponse = fetcher
    ? await fetcher("/api/sessions", init).then((res) => res.json())
    : ((await fetchApi<{
        reset?: number
        handedOff?: number
        resumed?: number
      }>("/api/sessions", init)) as SessionActionResponse)
  const refreshed = await refreshAfterAction(response, loadSessions)
  return { response, refreshed }
}

export function createSessionListCoordinator<T>(
  load: () => T | Promise<T>,
  isMounted: () => boolean,
  commit: (value: T) => void,
  afterRefresh?: (value: T) => void | Promise<void>
) {
  const loadSessions = createMountedInFlightLoader(load, isMounted, commit)
  let running: Promise<void> | null = null
  let again = false
  /**
   * 推送触发的重取:列表 + afterRefresh(活动会话转写)。
   * 在飞期间再来的失效只记一笔,落地后补跑一轮,不叠请求也不丢变更;失败静默等下次推送。
   */
  const refresh = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        try {
          const value = await loadSessions()
          if (afterRefresh) await afterRefresh(value)
        } catch {
          /* 静默,等下次推送 */
        }
      } while (again && isMounted())
    })().finally(() => {
      running = null
    })
    return running
  }
  return { loadSessions, refresh }
}
