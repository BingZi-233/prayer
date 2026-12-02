import { describe, expect, it } from "vitest"
import {
  advanceGeneration,
  isStaleHttpResponse,
} from "@/lib/core/live/http-generation"

describe("http generation", () => {
  it("代际前进后在飞 HTTP 视为过期,未前进则接受", () => {
    const started = 4
    expect(isStaleHttpResponse(started, started)).toBe(false)
    expect(isStaleHttpResponse(started, advanceGeneration(started))).toBe(true)
    expect(isStaleHttpResponse(0, 0)).toBe(false)
  })
})
