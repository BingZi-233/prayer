import { describe, expect, it } from "vitest"
import {
  LIVE_FALLBACK_TOPICS,
  LiveHub,
  type LiveHubTimers,
} from "@/lib/core/live/hub"
import {
  LIVE_LOG_LIMIT,
  LIVE_TOPICS,
  parseLiveMessage,
} from "@/lib/core/live/topics"

function fakeTimers() {
  let seq = 0
  const timeouts = new Map<number, () => void>()
  const delays = new Map<number, number>()
  const intervals = new Map<number, () => void>()
  const timers: LiveHubTimers = {
    setTimeout: (fn, ms) => {
      timeouts.set(++seq, fn)
      delays.set(seq, ms)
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
  const pendingDelays = () => [...timeouts.keys()].map((id) => delays.get(id))
  return {
    timers,
    timeouts,
    intervals,
    runTimeouts,
    tickIntervals,
    pendingDelays,
  }
}

function client() {
  const sent: string[] = []
  return {
    sent,
    send: (data: string) => void sent.push(data),
    parsed: () => sent.map((s) => parseLiveMessage(s)),
    topics: () =>
      sent.map((s) => {
        const m = parseLiveMessage(s)
        return m?.type === "invalidate" ? m.topics : []
      }),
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

  it("两次广播间隔不足 minIntervalMs 时推迟到间隔满,期间变更合并", () => {
    const t = fakeTimers()
    let now = 100_000
    const hub = new LiveHub({
      timers: t.timers,
      flushMs: 300,
      minIntervalMs: 5_000,
      now: () => now,
    })
    const a = client()
    hub.addClient(a)
    // 安静期后的首个变更只等合并窗口
    hub.notify("sessions")
    expect(t.pendingDelays()).toEqual([300])
    now += 300
    t.runTimeouts()
    // 紧接着的变更推迟到距上次广播满 5s
    now += 1_000
    hub.notify("status")
    hub.notify("groups")
    expect(t.pendingDelays()).toEqual([4_000])
    now += 4_000
    t.runTimeouts()
    expect(a.topics()).toEqual([["sessions"], ["status", "groups"]])
    // 间隔早已满足:回到合并窗口
    now += 60_000
    hub.notify("logs")
    expect(t.pendingDelays()).toEqual([300])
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

  it("有 provider 的主题 flush 时算一次快照并广播 data,其余仍 invalidate", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    let calls = 0
    hub.registerProvider("status", () => ({ n: ++calls }))
    const a = client()
    const b = client()
    hub.addClient(a)
    hub.addClient(b)
    expect(calls).toBe(2)
    expect(a.parsed()).toEqual([
      { type: "data", topic: "status", data: { n: 1 } },
    ])
    expect(b.parsed()).toEqual([
      { type: "data", topic: "status", data: { n: 2 } },
    ])
    a.sent.length = 0
    b.sent.length = 0
    hub.notify("status", "overview")
    t.runTimeouts()
    expect(calls).toBe(3)
    expect(a.parsed()).toEqual([
      { type: "data", topic: "status", data: { n: 3 } },
      { type: "invalidate", topics: ["overview"] },
    ])
    expect(b.parsed()).toEqual(a.parsed())
  })

  it("provider 抛错或返回 undefined 时降级为 invalidate,不打断其它主题", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    hub.registerProvider("status", () => {
      throw new Error("boom")
    })
    const a = client()
    hub.addClient(a)
    expect(a.parsed()).toEqual([{ type: "invalidate", topics: ["status"] }])
    a.sent.length = 0
    hub.registerProvider("status", () => undefined)
    hub.notify("status", "sessions")
    t.runTimeouts()
    expect(a.parsed()).toEqual([
      { type: "invalidate", topics: ["status", "sessions"] },
    ])
  })

  it("enqueue 缓冲增量随 flush 以 append 推出,超出上限丢最旧;无连接时丢弃", () => {
    const t = fakeTimers()
    const hub = new LiveHub({ timers: t.timers })
    hub.enqueue("logs", { seq: 1 })
    expect(t.timeouts.size).toBe(0)
    const a = client()
    hub.addClient(a)
    hub.notify("logs")
    t.runTimeouts()
    expect(a.parsed()).toEqual([{ type: "invalidate", topics: ["logs"] }])
    a.sent.length = 0
    for (let i = 1; i <= LIVE_LOG_LIMIT + 5; i++) {
      hub.enqueue("logs", { seq: i })
    }
    expect(t.timeouts.size).toBe(1)
    hub.notify("overview")
    t.runTimeouts()
    const messages = a.parsed()
    expect(messages).toHaveLength(2)
    expect(messages[0]).toEqual({
      type: "append",
      topic: "logs",
      entries: Array.from({ length: LIVE_LOG_LIMIT }, (_, i) => ({
        seq: i + 6,
      })),
    })
    expect(messages[1]).toEqual({
      type: "invalidate",
      topics: ["overview"],
    })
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
