import { describe, expect, it } from "vitest"
import { parseReflectionSource } from "@/lib/core/db/reflection-mappers"

describe("parseReflectionSource", () => {
  it("解析 qq / tg 规范 source", () => {
    expect(parseReflectionSource("human-reflection:qq:100:1700")).toEqual({
      channel: "qq",
      chatId: "100",
      ts: 1700,
    })
    expect(
      parseReflectionSource("human-reflection:tg:-1002816910724:1701")
    ).toEqual({
      channel: "tg",
      chatId: "-1002816910724",
      ts: 1701,
    })
  })

  it("识别已下线 discord 前缀，避免历史行变 null", () => {
    expect(parseReflectionSource("human-reflection:discord:99:1700")).toEqual({
      channel: "discord",
      chatId: "99",
      ts: 1700,
    })
  })

  it("旧两段 human-reflection:{gid}:{ts} 视为 qq", () => {
    expect(parseReflectionSource("human-reflection:100:1600")).toEqual({
      channel: "qq",
      chatId: "100",
      ts: 1600,
    })
  })

  it("畸形 source 返回 null", () => {
    expect(parseReflectionSource(null)).toBeNull()
    expect(parseReflectionSource("human-reflection")).toBeNull()
    expect(parseReflectionSource("human-reflection:foo:1:2")).toBeNull()
  })
})
