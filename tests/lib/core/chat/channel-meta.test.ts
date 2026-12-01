import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { CHANNEL_IDS } from "@/lib/core/chat/types"
import {
  CHANNEL_META,
  allChannelSecretFields,
  isHistoricalChannelPrefix,
  isLiveChannelId,
  parseChannelChatId,
  seedChannelEnv,
} from "@/lib/core/chat/channel-meta"

const SRC = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../lib/core/chat/channel-meta.ts"
)

describe("CHANNEL_META", () => {
  it("覆盖全部直播 ChannelId，不含 discord", () => {
    expect(Object.keys(CHANNEL_META)).toEqual([...CHANNEL_IDS])
    expect(CHANNEL_IDS).toEqual(["qq", "tg"])
    expect(isLiveChannelId("discord")).toBe(false)
    expect(isHistoricalChannelPrefix("discord")).toBe(true)
    expect(isHistoricalChannelPrefix("qq")).toBe(true)
    expect(isHistoricalChannelPrefix("tg")).toBe(true)
  })

  it("纯数据：不引 fs / grammy / OneBot 实现 / lib/channels", () => {
    const src = readFileSync(SRC, "utf8")
    const imports = [...src.matchAll(/from ["']([^"']+)["']/g)].map((m) => m[1])
    expect(imports.some((s) => s === "node:fs" || s === "fs")).toBe(false)
    expect(imports.some((s) => s.includes("grammy"))).toBe(false)
    expect(imports.some((s) => s.includes("channels/"))).toBe(false)
    expect(src).not.toMatch(/OneBotClient/)
  })

  it("secretFields / envSeed 覆盖 QQ 与 TG 凭证", () => {
    expect(allChannelSecretFields()).toEqual([
      "onebotAccessToken",
      "telegramBotToken",
    ])
    expect(seedChannelEnv({})).toEqual({})
    expect(
      seedChannelEnv({
        ONEBOT_WS_URL: "ws://x",
        ONEBOT_ACCESS_TOKEN: "tok",
        TELEGRAM_BOT_TOKEN: "tg",
      })
    ).toEqual({
      onebotWsUrl: "ws://x",
      onebotAccessToken: "tok",
      telegramBotToken: "tg",
    })
  })

  it("parseChannelChatId 按 chatIdFormat 校验", () => {
    expect(parseChannelChatId("qq", "187976588")).toBe("187976588")
    expect(parseChannelChatId("qq", " 12 ")).toBe("12")
    expect(parseChannelChatId("qq", "0")).toBeNull()
    expect(parseChannelChatId("qq", "-1")).toBeNull()
    expect(parseChannelChatId("qq", "abc")).toBeNull()
    expect(parseChannelChatId("tg", "-1002816910724")).toBe("-1002816910724")
    expect(parseChannelChatId("tg", "  x ")).toBe("x")
    expect(parseChannelChatId("tg", "   ")).toBeNull()
  })
})
