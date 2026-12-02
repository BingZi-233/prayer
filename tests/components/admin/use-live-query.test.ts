// @vitest-environment jsdom

import { createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { act } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  useLiveQuery,
  type UseLiveQueryOptions,
} from "@/components/admin/use-live-query"
import type { LiveSocketEvent } from "@/components/admin/live-socket"
import type { LiveTopic } from "@/lib/core/live/topics"

const live = vi.hoisted(() => ({
  listeners: [] as Array<(event: LiveSocketEvent) => void>,
}))

vi.mock("@/components/admin/live-socket", () => ({
  subscribeLive: (
    _topics: unknown,
    listener: (event: LiveSocketEvent) => void
  ) => {
    live.listeners.push(listener)
    return () => {
      live.listeners = live.listeners.filter((item) => item !== listener)
    }
  },
}))

const calls: string[] = []
const pending = new Map<string, Array<(response: Response) => void>>()

function queueResolve(
  url: string,
  resolve: (response: Response) => void
): void {
  const q = pending.get(url) ?? []
  q.push(resolve)
  pending.set(url, q)
}

async function respond(url: string, data: unknown): Promise<void> {
  const resolve = pending.get(url)?.shift()
  if (!resolve) throw new Error(`没有在途请求: ${url}`)
  await act(async () => {
    resolve(Response.json({ ok: true, data }))
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function waitForPending(url: string): Promise<void> {
  const start = Date.now()
  while (!pending.get(url)?.length) {
    if (Date.now() - start > 1000) {
      throw new Error(
        `等待 ${url} 超时,在途=${JSON.stringify([...pending.keys()])}`
      )
    }
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function renderLiveQuery<T>(
  url: string,
  topics: readonly LiveTopic[] = ["ranking"],
  options: UseLiveQueryOptions<T> = {}
) {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  let latest: ReturnType<typeof useLiveQuery<T>> | null = null

  function Host(props: { url: string }) {
    latest = useLiveQuery<T>(props.url, topics, options)
    return null
  }

  act(() => {
    root.render(createElement(Host, { url }))
  })

  return {
    get current() {
      if (!latest) throw new Error("hook 未挂载")
      return latest
    },
    rerender(nextUrl: string) {
      act(() => {
        root.render(createElement(Host, { url: nextUrl }))
      })
    },
    unmount() {
      act(() => {
        root.unmount()
      })
      container.remove()
    },
  }
}

type View = ReturnType<typeof renderLiveQuery>
let view: View | null = null

beforeEach(() => {
  calls.length = 0
  pending.clear()
  live.listeners = []
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string) => {
      const url = String(input)
      calls.push(url)
      return new Promise<Response>((resolve) => {
        queueResolve(url, resolve)
      })
    })
  )
})

afterEach(() => {
  view?.unmount()
  view = null
  vi.unstubAllGlobals()
})

describe("useLiveQuery", () => {
  it("请求在途时改 url,最终 fetch 新 url 并展示新数据", async () => {
    view = renderLiveQuery<{ id: string }>("/api/a")
    expect(calls).toEqual(["/api/a"])
    expect(view.current.data).toBeNull()

    view.rerender("/api/b")
    expect(calls).toEqual(["/api/a"])

    await respond("/api/a", { id: "a" })
    await waitForPending("/api/b")
    expect(view.current.data).toBeNull()

    await respond("/api/b", { id: "b" })
    expect(view.current.data).toEqual({ id: "b" })
    expect(calls).toEqual(["/api/a", "/api/b"])
  })

  it("重连即使 acceptData 也 HTTP 重取", async () => {
    view = renderLiveQuery<{ n: number }>("/api/status", ["status"], {
      acceptData: true,
    })
    await respond("/api/status", { n: 1 })
    expect(view.current.data).toEqual({ n: 1 })
    expect(calls).toEqual(["/api/status"])

    await act(async () => {
      for (const listener of live.listeners) {
        listener({ type: "reconnect" })
      }
    })
    await waitForPending("/api/status")
    await respond("/api/status", { n: 2 })
    expect(view.current.data).toEqual({ n: 2 })
    expect(calls).toEqual(["/api/status", "/api/status"])
  })

  it("重连 HTTP 在途时快照到达,过期 HTTP 不覆盖快照", async () => {
    view = renderLiveQuery<{ n: string | number }>("/api/status", ["status"], {
      acceptData: true,
    })
    await respond("/api/status", { n: 1 })

    await act(async () => {
      for (const listener of live.listeners) {
        listener({ type: "reconnect" })
      }
    })
    await waitForPending("/api/status")

    await act(async () => {
      for (const listener of live.listeners) {
        listener({
          type: "data",
          topic: "status",
          data: { n: "snap" },
        })
      }
    })
    expect(view.current.data).toEqual({ n: "snap" })

    await respond("/api/status", { n: "http" })
    expect(view.current.data).toEqual({ n: "snap" })
    expect(calls).toEqual(["/api/status", "/api/status"])
  })
})
