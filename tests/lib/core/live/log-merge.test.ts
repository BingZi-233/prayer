import { describe, expect, it } from "vitest"
import {
  LIVE_LOG_LIMIT,
  appendLogEntries,
  asSeqEntries,
} from "@/lib/core/live/log-merge"

const e = (seq: number, msg = `m${seq}`) => ({ seq, msg })

describe("asSeqEntries", () => {
  it("只保留带数字 seq 的对象,非数组当空", () => {
    expect(asSeqEntries(null)).toEqual([])
    expect(asSeqEntries("x")).toEqual([])
    expect(
      asSeqEntries([{ seq: 1 }, { msg: "no" }, null, { seq: "2" }, { seq: 3 }])
    ).toEqual([{ seq: 1 }, { seq: 3 }])
  })
})

describe("appendLogEntries", () => {
  it("只追加 seq 大于当前最大的条目,重复 seq 丢弃,按 seq 升序", () => {
    const current = [e(1), e(3)]
    expect(appendLogEntries(current, [e(2), e(5), e(5), e(4), e(3)])).toEqual([
      e(1),
      e(3),
      e(4),
      e(5),
    ])
  })

  it("incoming 全被丢弃且未超限时返回原引用", () => {
    const current = [e(1), e(2)]
    expect(appendLogEntries(current, [e(1), e(2)])).toBe(current)
  })

  it("以 HTTP 整份为基线再合并之后的增量,不重复也不丢新条", () => {
    const http = [e(1), e(2), e(3)]
    const live = [e(2), e(3), e(4), e(5)]
    expect(appendLogEntries(http, live)).toEqual([e(1), e(2), e(3), e(4), e(5)])
  })

  it("超过上限丢掉最旧,保留最新 limit 条", () => {
    const current = Array.from({ length: LIVE_LOG_LIMIT }, (_, i) => e(i + 1))
    const next = appendLogEntries(current, [
      e(LIVE_LOG_LIMIT + 1),
      e(LIVE_LOG_LIMIT + 2),
    ])
    expect(next).toHaveLength(LIVE_LOG_LIMIT)
    expect(next[0]).toEqual(e(3))
    expect(next[LIVE_LOG_LIMIT - 1]).toEqual(e(LIVE_LOG_LIMIT + 2))
  })
})
