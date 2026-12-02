import { describe, expect, it } from "vitest"
import {
  LIVE_FALLBACK_TOPICS,
  LiveHub,
  type LiveHubTimers,
} from "@/lib/core/live/hub"
import { LIVE_TOPICS, parseLiveMessage } from "@/lib/core/live/topics"

function fakeTimers() {
  let seq = 0
  const timeouts = new Map<number, () => void>()
  const intervals = new Map<number, () => void>()
  const timers: LiveHubTimers = {
    setTimeout: (fn) => {
      timeouts.set(++seq, fn)
      return seq
    },
    clearTimeout: (h) => void timeouts.delete(h as number),
    setInterval: (fn) => {
      intervals.set(++seq, fn)
      return seq
    },
    clearInterval: (h) => void intervals.delete(h as number),
  }
  const runTimeouts = () => {
    const fns = [...timeouts.values()]
    timeouts.clear()
    for (const fn of fns) fn()
  }
  const tickIntervals = () => {
    for (const fn of intervals.values()) fn()
  }
  return { timers, timeouts, intervals, runTimeouts, tickIntervals }
}

function client() {
  const sent: string[] = []
  return {
    sent,
    send: (data: string) => void sent.push(data),
    topics: () => sent.map((s) => parseLiveMessage(s)?.topics ?? []),
  }
}

describe("LiveHub", () => {
  it("无连接时 notify 直接丢弃,不排定时器", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    hub.notify("logs")
    expect(t.timeouts.size).toBe(0)
    expect(t.intervals.size).toBe(0)
  })

  it("窗口内多次 notify 合并去重为一条消息,广播给所有连接", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    const a = client()
    const b = client()
    hub.addClient(a)
    hub.addClient(b)
    hub.notify("logs")
    hub.notify("logs", "sessions")
    hub.notify("status")
    expect(t.timeouts.size).toBe(1)
    t.runTimeouts()
    expect(a.topics()).toEqual([["logs", "sessions", "status"]])
    expect(b.sent).toEqual(a.sent)
    t.runTimeouts()
    expect(a.sent).toHaveLength(1)
  })

  it("notifyAll 覆盖全部主题", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    const a = client()
    hub.addClient(a)
    hub.notifyAll()
    t.runTimeouts()
    expect(new Set(a.topics()[0])).toEqual(new Set(LIVE_TOPICS))
  })

  it("兜底定时器仅在有连接时运行,最后一个连接离开即停", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    const a = client()
    const removeA = hub.addClient(a)
    const removeB = hub.addClient(client())
    expect(t.intervals.size).toBe(1)
    t.tickIntervals()
    t.runTimeouts()
    expect(a.topics()).toEqual([LIVE_FALLBACK_TOPICS])
    removeA()
    expect(t.intervals.size).toBe(1)
    hub.notify("logs")
    removeB()
    expect(t.intervals.size).toBe(0)
    expect(t.timeouts.size).toBe(0)
    expect(hub.clientCount).toBe(0)
  })

  it("send 抛错的连接被移除,不影响其它连接", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    const good = client()
    hub.addClient({
      send: () => {
        throw new Error("closed")
      },
    })
    hub.addClient(good)
    hub.notify("audit")
    t.runTimeouts()
    expect(good.topics()).toEqual([["audit"]])
    expect(hub.clientCount).toBe(1)
  })
})

describe("parseLiveMessage", () => {
  it("过滤未知主题,拒绝非法消息", () => {
    expect(
      parseLiveMessage('{"type":"invalidate","topics":["logs","nope"]}')
    ).toEqual({ type: "invalidate", topics: ["logs"] })
    expect(parseLiveMessage("not json")).toBeNull()
    expect(parseLiveMessage('{"type":"other","topics":[]}')).toBeNull()
    expect(parseLiveMessage(42)).toBeNull()
  })
})
