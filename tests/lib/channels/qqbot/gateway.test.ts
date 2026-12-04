import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  QqBotGateway,
  type QqBotSocket,
  type QqBotWebSocketCtor,
} from "@/lib/channels/qqbot/gateway"

class FakeWebSocket implements QqBotSocket {
  static instances: FakeWebSocket[] = []
  readyState = 0
  sent: string[] = []
  private readonly handlers = new Map<
    string,
    ((...args: unknown[]) => void)[]
  >()

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }

  on(event: string, listener: (...args: unknown[]) => void): this {
    const list = this.handlers.get(event) ?? []
    list.push(listener)
    this.handlers.set(event, list)
    return this
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code = 1000, reason = ""): void {
    this.readyState = 3
    this.emit("close", code, Buffer.from(reason))
  }

  terminate(): void {
    this.close(1006, "terminate")
  }

  emit(event: string, ...args: unknown[]): void {
    for (const cb of this.handlers.get(event) ?? []) cb(...args)
  }

  open(): void {
    this.readyState = 1
    this.emit("open")
  }

  receive(frame: unknown): void {
    this.emit("message", Buffer.from(JSON.stringify(frame)))
  }
}

const FakeWS = FakeWebSocket as unknown as QqBotWebSocketCtor

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

function sentOps(ws: FakeWebSocket): number[] {
  return ws.sent.map((s) => (JSON.parse(s) as { op: number }).op)
}

function lastPayload(ws: FakeWebSocket): unknown {
  return JSON.parse(ws.sent[ws.sent.length - 1]!)
}

describe("QqBotGateway", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeWebSocket.instances = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("Hello → Identify → READY", async () => {
    const gw = new QqBotGateway({
      getToken: async () => "tok",
      getGatewayUrl: async () => "wss://gw.test/ws",
      WebSocketCtor: FakeWS,
    })
    await gw.start()
    await flush()
    const ws = FakeWebSocket.instances[0]!
    expect(ws.url).toBe("wss://gw.test/ws")
    ws.open()
    ws.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    expect(lastPayload(ws)).toMatchObject({
      op: 2,
      d: {
        token: "QQBot tok",
        intents: 1 << 25,
        shard: [0, 1],
        properties: {},
      },
    })
    ws.receive({ op: 0, t: "READY", s: 1, d: { session_id: "sess-1" } })
    expect(gw.isConnected()).toBe(true)
    expect(gw.stats().sessionId).toBe("sess-1")
    expect(gw.stats().resumed).toBe(false)
    await gw.stop()
  })

  it("心跳带最新 s", async () => {
    const onDispatch = vi.fn()
    const gw = new QqBotGateway({
      getToken: async () => "tok",
      getGatewayUrl: async () => "wss://gw.test/ws",
      WebSocketCtor: FakeWS,
      onDispatch,
    })
    await gw.start()
    await flush()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    ws.receive({ op: 0, t: "READY", s: 1, d: { session_id: "sess-1" } })
    ws.receive({
      op: 0,
      t: "GROUP_AT_MESSAGE_CREATE",
      s: 9,
      d: { id: "m-9" },
    })
    expect(onDispatch).toHaveBeenCalledWith({
      t: "GROUP_AT_MESSAGE_CREATE",
      s: 9,
      d: { id: "m-9" },
    })
    await vi.advanceTimersByTimeAsync(10_000)
    const beats = ws.sent
      .map((s) => JSON.parse(s) as { op: number; d: unknown })
      .filter((f) => f.op === 1)
    expect(beats.at(-1)).toEqual({ op: 1, d: 9 })
    await gw.stop()
  })

  it("断线后 Resume", async () => {
    const gw = new QqBotGateway({
      getToken: async () => "tok",
      getGatewayUrl: async () => "wss://gw.test/ws",
      WebSocketCtor: FakeWS,
    })
    await gw.start()
    await flush()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    ws.receive({ op: 0, t: "READY", s: 3, d: { session_id: "sess-1" } })
    ws.close(1006, "gone")
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    const ws2 = FakeWebSocket.instances[1]!
    expect(ws2).toBeTruthy()
    ws2.open()
    ws2.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    expect(lastPayload(ws2)).toMatchObject({
      op: 6,
      d: { token: "QQBot tok", session_id: "sess-1", seq: 3 },
    })
    ws2.receive({ op: 0, t: "RESUMED", s: 4, d: {} })
    expect(gw.isConnected()).toBe(true)
    expect(gw.stats().resumed).toBe(true)
    await gw.stop()
  })

  it("op9 清 session 后重新 Identify", async () => {
    const gw = new QqBotGateway({
      getToken: async () => "tok",
      getGatewayUrl: async () => "wss://gw.test/ws",
      WebSocketCtor: FakeWS,
    })
    await gw.start()
    await flush()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    ws.receive({ op: 0, t: "READY", s: 1, d: { session_id: "sess-1" } })
    ws.receive({ op: 9, d: false })
    await flush()
    expect(sentOps(ws).filter((op) => op === 2).length).toBeGreaterThanOrEqual(
      2
    )
    expect(lastPayload(ws)).toMatchObject({ op: 2 })
    expect(gw.stats().sessionId).toBeUndefined()
    await gw.stop()
  })

  it("stop 后不重连、不再派发", async () => {
    const onDispatch = vi.fn()
    const gw = new QqBotGateway({
      getToken: async () => "tok",
      getGatewayUrl: async () => "wss://gw.test/ws",
      WebSocketCtor: FakeWS,
      onDispatch,
    })
    await gw.start()
    await flush()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    ws.receive({ op: 0, t: "READY", s: 1, d: { session_id: "sess-1" } })
    await gw.stop()
    expect(gw.isConnected()).toBe(false)
    ws.receive({
      op: 0,
      t: "GROUP_AT_MESSAGE_CREATE",
      s: 2,
      d: { id: "late" },
    })
    expect(onDispatch).not.toHaveBeenCalled()
    const before = FakeWebSocket.instances.length
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(FakeWebSocket.instances.length).toBe(before)
  })

  async function readyGateway(): Promise<{
    gw: QqBotGateway
    ws: FakeWebSocket
  }> {
    const gw = new QqBotGateway({
      getToken: async () => "tok",
      getGatewayUrl: async () => "wss://gw.test/ws",
      WebSocketCtor: FakeWS,
    })
    await gw.start()
    await flush()
    const ws = FakeWebSocket.instances[0]!
    ws.open()
    ws.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    ws.receive({ op: 0, t: "READY", s: 3, d: { session_id: "sess-1" } })
    return { gw, ws }
  }

  it("READY 后立即发首跳,不等满一个周期", async () => {
    const { gw, ws } = await readyGateway()
    expect(lastPayload(ws)).toEqual({ op: 1, d: 3 })
    await gw.stop()
  })

  it("close 4009 保留 session 走 Resume", async () => {
    const { gw, ws } = await readyGateway()
    ws.close(4009, "expired")
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    const ws2 = FakeWebSocket.instances[1]!
    ws2.open()
    ws2.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    expect(lastPayload(ws2)).toMatchObject({ op: 6 })
    await gw.stop()
  })

  it("close 4006 丢 session 改走 Identify", async () => {
    const { gw, ws } = await readyGateway()
    ws.close(4006, "invalid session")
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    const ws2 = FakeWebSocket.instances[1]!
    ws2.open()
    ws2.receive({ op: 10, d: { heartbeat_interval: 10_000 } })
    await flush()
    expect(lastPayload(ws2)).toMatchObject({ op: 2 })
    await gw.stop()
  })

  it("close 4915 封禁等致命码不再重连", async () => {
    const { gw, ws } = await readyGateway()
    ws.close(4915, "banned")
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(FakeWebSocket.instances.length).toBe(1)
    expect(gw.isConnected()).toBe(false)
    expect(gw.stats().lastError).toContain("4915")
    await gw.stop()
  })
})
