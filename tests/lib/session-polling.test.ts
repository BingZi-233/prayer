import { describe, expect, it, vi } from "vitest"
import {
  commitIfMounted,
  createInFlightLoader,
  createMountedInFlightLoader,
  createSessionListCoordinator,
  refreshAfterAction,
  postSessionAction,
} from "@/components/admin/session-polling"

describe("session list coordinator", () => {
  it("does not commit a completed load after unmount", () => {
    let mounted = false
    const commit = vi.fn()

    expect(commitIfMounted("sessions", () => mounted, commit)).toBe(false)
    expect(commit).not.toHaveBeenCalled()

    mounted = true
    expect(commitIfMounted("sessions", () => mounted, commit)).toBe(true)
    expect(commit).toHaveBeenCalledWith("sessions")
  })

  it("shares a mounted page loader and skips commit after cleanup", async () => {
    let resolve!: (value: string) => void
    let mounted = true
    const commit = vi.fn()
    const load = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((r) => {
            resolve = r
          })
      )
      .mockResolvedValue("sessions")
    const shared = createMountedInFlightLoader(load, () => mounted, commit)

    const first = shared()
    const second = shared()
    void second
    await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)

    mounted = false
    resolve("sessions")
    await expect(first).resolves.toBe("sessions")
    expect(commit).not.toHaveBeenCalled()

    mounted = true
    await expect(shared()).resolves.toBe("sessions")
    expect(commit).toHaveBeenCalledWith("sessions")
  })

  it("shares one list load between poll and real page action paths", async () => {
    let resolve!: (value: string) => void
    let mounted = true
    const commit = vi.fn()
    const load = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((r) => {
            resolve = r
          })
      )
      .mockResolvedValue("sessions")
    const coordinator = createSessionListCoordinator(
      load,
      () => mounted,
      commit
    )

    const polled = coordinator.refresh()
    const manualActions = [
      refreshAfterAction(
        { action: "reset_all", ok: true },
        coordinator.loadSessions
      ),
      refreshAfterAction(
        { action: "reset", ok: true },
        coordinator.loadSessions
      ),
      refreshAfterAction(
        { action: "resume_handoff", ok: true },
        coordinator.loadSessions
      ),
    ]
    await Promise.resolve()
    await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)
    mounted = false
    resolve("sessions")
    await Promise.all([polled, ...manualActions])
    expect(commit).not.toHaveBeenCalled()

    mounted = true
    await coordinator.loadSessions()
    expect(commit).toHaveBeenCalledWith("sessions")
  })

  it("swallows afterRefresh failures so the next push still refreshes", async () => {
    const afterRefresh = vi
      .fn()
      .mockRejectedValue(new Error("transcript failure"))
    const coordinator = createSessionListCoordinator(
      vi.fn().mockResolvedValue("sessions"),
      () => true,
      vi.fn(),
      afterRefresh
    )

    await coordinator.refresh()
    expect(afterRefresh).toHaveBeenCalledTimes(1)
    await coordinator.refresh()
    expect(afterRefresh).toHaveBeenCalledTimes(2)
  })

  it("coalesces pushes during an in-flight refresh into one follow-up", async () => {
    const resolvers: ((value: string) => void)[] = []
    const load = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolvers.push(r)
        })
    )
    const coordinator = createSessionListCoordinator(load, () => true, vi.fn())

    const first = coordinator.refresh()
    expect(coordinator.refresh()).toBe(first)
    void coordinator.refresh()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)

    resolvers.shift()!("a")
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(2)
    resolvers.shift()!("b")
    await first
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("refreshes only for real successful page action responses", async () => {
    const load = vi.fn().mockResolvedValue("sessions")
    const responses = [
      { action: "reset_all", ok: true },
      { action: "reset", ok: true },
      { action: "resume_handoff", ok: true },
    ]
    for (const response of responses) {
      await expect(refreshAfterAction(response, load)).resolves.toBe("sessions")
    }
    await expect(
      refreshAfterAction({ action: "reset_all", ok: false }, load)
    ).resolves.toBeNull()
    await expect(
      refreshAfterAction({ action: "reset", ok: false }, load)
    ).resolves.toBeNull()
    await expect(
      refreshAfterAction({ action: "resume_handoff", ok: false }, load)
    ).resolves.toBeNull()
    expect(load).toHaveBeenCalledTimes(3)
  })

  it("posts real session action bodies and refreshes only successful responses", async () => {
    let resolve!: (value: string) => void
    const load = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolve = r
        })
    )
    const coordinator = createSessionListCoordinator(load, () => true, vi.fn())
    const requests: unknown[] = []
    const fetcher = vi.fn(async (_input: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)))
      const body = JSON.parse(String(init.body)) as { action: string }
      return {
        json: async () => ({ ok: body.action !== "reset", data: {} }),
      }
    })

    const poll = coordinator.refresh()
    const action1 = postSessionAction(
      "reset_all",
      undefined,
      coordinator.loadSessions,
      fetcher
    )
    const action2 = postSessionAction(
      "reset",
      "qq:1:2",
      coordinator.loadSessions,
      fetcher
    )
    const action3 = postSessionAction(
      "resume_handoff",
      "tg:-3:4",
      coordinator.loadSessions,
      fetcher
    )
    await Promise.resolve()
    await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)
    resolve("sessions")
    await Promise.all([poll, action1, action2, action3])

    expect(requests).toEqual([
      { action: "reset_all" },
      { action: "reset", key: "qq:1:2" },
      { action: "resume_handoff", key: "tg:-3:4" },
    ])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("reuses the same promise for concurrent external loads", async () => {
    let resolve!: (value: string) => void
    const load = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolve = r
        })
    )
    const shared = createInFlightLoader(load)

    const first = shared()
    const second = shared()

    expect(first).toBe(second)
    await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)
    resolve("sessions")
    await expect(first).resolves.toBe("sessions")
  })

  it("allows retry after a rejected load", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce("sessions")
    const shared = createInFlightLoader(load)

    await expect(shared()).rejects.toThrow("temporary")
    await expect(shared()).resolves.toBe("sessions")
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("turns a synchronous loader throw into a rejected promise and allows retry", async () => {
    let attempts = 0
    const load = vi.fn(() => {
      attempts += 1
      if (attempts === 1) throw new Error("sync failure")
      return "sessions"
    })
    const shared = createInFlightLoader(load)

    await expect(shared()).rejects.toThrow("sync failure")
    await expect(shared()).resolves.toBe("sessions")
    expect(load).toHaveBeenCalledTimes(2)
  })
})
