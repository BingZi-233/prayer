import { describe, expect, it } from "vitest"
import { bus } from "@/lib/core/bus"
import { PROACTIVE_SUFFIX } from "@/lib/model/prompt"
import {
  buildProactivePrompt,
  emitSilent,
  groupByUser,
} from "@/lib/conversation/pollers/unanswered-helpers"

describe("groupByUser", () => {
  it("空列表得到空 Map", () => {
    expect([...groupByUser([])]).toEqual([])
  })

  it("同用户多句拼 text，代表取最后一条", () => {
    const byUser = groupByUser([
      {
        id: 1,
        userId: "200",
        text: "价格?",
        createdAt: 10,
        messageId: "m1",
      },
      {
        id: 2,
        userId: "200",
        text: "还是那样",
        createdAt: 20,
        messageId: "m2",
      },
      {
        id: 3,
        userId: "201",
        text: "额度",
        createdAt: 15,
        messageId: null,
      },
    ])
    expect([...byUser.entries()]).toEqual([
      [
        "200",
        {
          text: "价格?\n还是那样",
          lastText: "还是那样",
          questionTs: 20,
          messageId: "m2",
          rowId: 2,
        },
      ],
      [
        "201",
        {
          text: "额度",
          lastText: "额度",
          questionTs: 15,
          messageId: null,
          rowId: 3,
        },
      ],
    ])
  })
})

describe("buildProactivePrompt", () => {
  it("主动指令与正文之间空一行", () => {
    expect(buildProactivePrompt("【当前消息】怎么充值")).toBe(
      `${PROACTIVE_SUFFIX}\n\n【当前消息】怎么充值`
    )
  })
})

describe("emitSilent", () => {
  it("五处共用同一 payload 形状", () => {
    const events: unknown[] = []
    const onRec = (e: unknown) => events.push(e)
    bus.on("resolution.recorded", onRec)
    try {
      emitSilent({
        sessionKey: "qq:1:2",
        channel: "qq",
        chatId: "1",
        userId: "2",
        detail: "not_answerable",
      })
      expect(events).toEqual([
        {
          kind: "proactive_silent",
          sessionKey: "qq:1:2",
          channel: "qq",
          chatId: "1",
          userId: "2",
          detail: "not_answerable",
        },
      ])
    } finally {
      bus.off("resolution.recorded", onRec)
    }
  })
})
