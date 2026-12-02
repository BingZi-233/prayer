import { describe, expect, it } from "vitest"
import { policyWritePayload } from "@/components/admin/groups/policy-payload"
import type { GroupPolicy } from "@/components/admin/groups/types"

const policy: GroupPolicy = { proactiveEnabled: true }

describe("policyWritePayload", () => {
  it("QQ 写入新键并清掉历史裸群号键", () => {
    expect(
      policyWritePayload(
        { channel: "qq", chatId: "100", policyKey: "qq:100" },
        policy
      )
    ).toEqual({
      "qq:100": policy,
      "100": null,
    })
  })

  it("清策略时 QQ 同样清裸键", () => {
    expect(
      policyWritePayload(
        { channel: "qq", chatId: "100", policyKey: "qq:100" },
        null
      )
    ).toEqual({
      "qq:100": null,
      "100": null,
    })
  })

  it("Telegram 负数 chatId 不清裸键", () => {
    expect(
      policyWritePayload(
        {
          channel: "tg",
          chatId: "-1001234",
          policyKey: "tg:-1001234",
        },
        policy
      )
    ).toEqual({
      "tg:-1001234": policy,
    })
  })
})
