import { beforeEach, describe, expect, it, vi } from "vitest"

const { getAppContextMock } = vi.hoisted(() => ({
  getAppContextMock: vi.fn(),
}))

vi.mock("@/lib/core/app-context", () => ({
  getAppContext: getAppContextMock,
}))

vi.mock("@/lib/knowledge/reflection/stats", () => ({
  buildGroupChatStats: () => ({
    cursors: new Map(),
    msg: new Map(),
    sed: new Map(),
  }),
}))

import { GET } from "@/app/api/groups/activity/route"

function cfg(over: Record<string, unknown> = {}) {
  return {
    enabledChats: [],
    adminSurface: null,
    groupPolicies: {},
    proactiveEnabled: false,
    proactiveSilenceMs: 180_000,
    ...over,
  }
}

async function groupsOf() {
  const res = await GET()
  const body = await res.json()
  expect(res.status).toBe(200)
  expect(body.ok).toBe(true)
  return body.data.groups as Array<{
    channel: string
    chatId: string
    policyKey: string
  }>
}

beforeEach(() => {
  getAppContextMock.mockReturnValue({
    cfg: cfg(),
    repo: {},
  })
})

describe("GET /api/groups/activity 策略键", () => {
  it('裸 "100" 归为 qq', async () => {
    getAppContextMock.mockReturnValue({
      cfg: cfg({
        groupPolicies: { "100": { proactiveEnabled: true } },
      }),
      repo: {},
    })
    const groups = await groupsOf()
    expect(groups).toEqual([
      expect.objectContaining({
        channel: "qq",
        chatId: "100",
        policyKey: "qq:100",
      }),
    ])
  })

  it("Telegram 负数裸键不得当成裸 QQ 键", async () => {
    getAppContextMock.mockReturnValue({
      cfg: cfg({
        groupPolicies: { "-1001234": { proactiveEnabled: true } },
      }),
      repo: {},
    })
    expect(await groupsOf()).toEqual([])
  })

  it("tg:-1001234 新键仍归 Telegram", async () => {
    getAppContextMock.mockReturnValue({
      cfg: cfg({
        groupPolicies: { "tg:-1001234": { notifyAdminOnHandoff: false } },
      }),
      repo: {},
    })
    const groups = await groupsOf()
    expect(groups).toEqual([
      expect.objectContaining({
        channel: "tg",
        chatId: "-1001234",
        policyKey: "tg:-1001234",
      }),
    ])
  })
})
