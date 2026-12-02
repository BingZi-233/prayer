import { describe, expect, it } from "vitest"
import { parseLiveMessage } from "@/lib/core/live/topics"

describe("parseLiveMessage", () => {
  it("过滤未知主题,拒绝非法 invalidate", () => {
    expect(
      parseLiveMessage('{"type":"invalidate","topics":["logs","nope"]}')
    ).toEqual({ type: "invalidate", topics: ["logs"] })
    expect(parseLiveMessage("not json")).toBeNull()
    expect(parseLiveMessage('{"type":"other","topics":[]}')).toBeNull()
    expect(parseLiveMessage(42)).toBeNull()
    expect(parseLiveMessage('{"type":"invalidate"}')).toBeNull()
  })

  it("解析 data 快照,坏形状返回 null", () => {
    expect(
      parseLiveMessage('{"type":"data","topic":"status","data":{"state":"ok"}}')
    ).toEqual({
      type: "data",
      topic: "status",
      data: { state: "ok" },
    })
    expect(
      parseLiveMessage('{"type":"data","topic":"status","data":null}')
    ).toEqual({ type: "data", topic: "status", data: null })
    expect(parseLiveMessage('{"type":"data","topic":"status"}')).toBeNull()
    expect(
      parseLiveMessage('{"type":"data","topic":"nope","data":{}}')
    ).toBeNull()
    expect(parseLiveMessage('{"type":"data","data":{}}')).toBeNull()
  })

  it("解析 append 增量,坏形状返回 null", () => {
    expect(
      parseLiveMessage('{"type":"append","topic":"logs","entries":[{"seq":1}]}')
    ).toEqual({
      type: "append",
      topic: "logs",
      entries: [{ seq: 1 }],
    })
    expect(
      parseLiveMessage('{"type":"append","topic":"logs","entries":[]}')
    ).toEqual({ type: "append", topic: "logs", entries: [] })
    expect(
      parseLiveMessage('{"type":"append","topic":"logs","entries":"x"}')
    ).toBeNull()
    expect(
      parseLiveMessage('{"type":"append","topic":"nope","entries":[]}')
    ).toBeNull()
    expect(parseLiveMessage('{"type":"append","entries":[]}')).toBeNull()
  })
})
