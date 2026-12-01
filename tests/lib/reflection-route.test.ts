import { beforeEach, describe, expect, it, vi } from "vitest"
import { isAdminAuditRequestId } from "@/lib/core/admin-audit"
import { openDb } from "@/lib/core/db"
import { Repo } from "@/lib/core/db/repo"
import { insertReflectionMeta } from "@/tests/helpers/reflection-seed"

const {
  getAppContextMock,
  runPromoteMock,
  promoteEntryMock,
  withKbMutationLockMock,
  withTimeoutFnMock,
  emitErrorSafelyMock,
  reflectionEntriesMock,
  reflectionEntryDetailMock,
  setReflectionStatusMock,
  setReflectionStatusesMock,
  setPromoteAtMock,
  beginMock,
  finishMock,
  scheduledJobs,
} = vi.hoisted(() => {
  const reflectionEntries = vi.fn(() => [])
  const begin = vi.fn(() => 1)
  const finish = vi.fn(() => true)
  const repo = {
    adminAudit: { begin, finish },
    reflectionEntries,
    reflectionEntryDetail: vi.fn(),
    setReflectionStatus: vi.fn(),
    setReflectionStatuses: vi.fn(),
    setPromoteAt: vi.fn(),
    recordPromoteFailure: vi.fn(),
  }
  return {
    getAppContextMock: vi.fn(() => ({
      cfg: {
        reflectPromoteMinEntries: 1,
        reflectPromoteMaxPerRun: 5,
        reflectNotifyAdmin: false,
        adminSurface: null,
      },
      repo,
      configRepo: repo,
    })),
    runPromoteMock: vi.fn(),
    promoteEntryMock: vi.fn(),
    withKbMutationLockMock: vi.fn((fn: () => Promise<unknown>) => fn()),
    // 透传包装:这里测的是「路由有没有套超时、套的是哪个常量」,不是超时本身
    // (withTimeout 自己的行为另有测试)。返回原函数即可,断言靠调用参数。
    withTimeoutFnMock: vi.fn(
      (_ms: number, fn: (text: string) => unknown) => fn
    ),
    emitErrorSafelyMock: vi.fn(),
    reflectionEntriesMock: reflectionEntries,
    reflectionEntryDetailMock: repo.reflectionEntryDetail,
    setReflectionStatusMock: repo.setReflectionStatus,
    setReflectionStatusesMock: repo.setReflectionStatuses,
    setPromoteAtMock: repo.setPromoteAt,
    beginMock: begin,
    finishMock: finish,
    scheduledJobs: [] as (() => Promise<void>)[],
  }
})

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (work: () => Promise<void>) => {
    scheduledJobs.push(work)
  },
}))

vi.mock("@/lib/core/app-context", () => ({
  getAppContext: getAppContextMock,
}))
// 筛选口径用真实实现(candidatesBefore 与 considered 同口径),只换掉会调 LLM 的入口
vi.mock("@/lib/knowledge/reflection/promoter", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/knowledge/reflection/promoter")
  >()),
  runPromote: runPromoteMock,
  promoteEntry: promoteEntryMock,
}))
vi.mock("@/lib/knowledge/mutation-lock", () => ({
  withKbMutationLock: withKbMutationLockMock,
}))
vi.mock("@/lib/model/embed", () => ({
  embed: vi.fn(),
}))
// 只换掉 withTimeoutFn,常量仍取真实值:这样 resolve() 用了别的超时值也会红。
vi.mock("@/lib/model/timeout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/model/timeout")>()),
  withTimeoutFn: withTimeoutFnMock,
}))
vi.mock("@/lib/core/bus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/core/bus")>()),
  emitErrorSafely: emitErrorSafelyMock,
}))

import { POST as promote } from "@/app/api/reflection/promote/route"
import { GET, PATCH, POST } from "@/app/api/reflection/route"
import { GET as jobStatus } from "@/app/api/reflection/jobs/[id]/route"
import { embed as embedMock } from "@/lib/model/embed"
import { DEFAULT_EMBED_TIMEOUT_MS } from "@/lib/model/timeout"

const emptyPost = () => new Request("http://x", { method: "POST" })

function expectRequestId(response: Response): string {
  const requestId = response.headers.get("x-request-id")
  expect(isAdminAuditRequestId(requestId)).toBe(true)
  return requestId!
}

beforeEach(() => {
  vi.clearAllMocks()
  scheduledJobs.length = 0
  reflectionEntriesMock.mockReturnValue([])
  reflectionEntryDetailMock.mockReturnValue({
    id: 7,
    content: "FAQ",
    status: "approved",
  })
  setReflectionStatusMock.mockReturnValue(true)
  setReflectionStatusesMock.mockReturnValue({
    updatedIds: [7, 8],
    conflictIds: [],
    missingIds: [],
  })
  runPromoteMock.mockResolvedValue({ considered: 0, promoted: 0 })
  promoteEntryMock.mockResolvedValue({
    ok: true,
    file: "retrieval/faq/api-errors.md",
    content: "FAQ",
  })
})

describe("manual reflection routes", () => {
  it("异步升格在模型开始前返回202,重复请求复用任务,状态接口返回最终结果", async () => {
    const request = () =>
      new Request("http://x/api/reflection/promote", {
        method: "POST",
        headers: { Prefer: "respond-async" },
      })
    runPromoteMock.mockResolvedValue({ considered: 3, promoted: 1 })
    const response = await promote(request())
    const { data } = await response.json()
    expect(response.status).toBe(202)
    expect(response.headers.get("preference-applied")).toBe("respond-async")
    expect(data.status).toBe("running")
    expect(runPromoteMock).not.toHaveBeenCalled()
    expect(beginMock).not.toHaveBeenCalled()
    expect((await (await promote(request())).json()).data.jobId).toBe(
      data.jobId
    )
    expect(scheduledJobs).toHaveLength(1)
    const status = () =>
      jobStatus(new Request("http://x"), {
        params: Promise.resolve({ id: data.jobId }),
      })
    expect((await (await status()).json()).data.status).toBe("running")
    await scheduledJobs[0]()
    expect((await (await status()).json()).data).toMatchObject({
      status: "completed",
      httpStatus: 200,
      result: { ok: true, data: { considered: 3, promoted: 1 } },
    })
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ httpStatus: 200, result: "accepted" })
    )
  })

  it("异步单条升格在模型开始前返回202,任务执行后才调用成文", async () => {
    const patch = await PATCH(
      new Request("http://x", {
        method: "PATCH",
        headers: {
          Prefer: "respond-async",
          "content-type": "application/json",
        },
        body: JSON.stringify({ id: 7, action: "promote" }),
      }) as never
    )
    expect(patch.status).toBe(202)
    expect(promoteEntryMock).not.toHaveBeenCalled()
    await scheduledJobs[0]()
    expect(promoteEntryMock).toHaveBeenCalledTimes(1)
  })

  it("GET 不再返回整理字段(compactions / compactMs / compactMinEntries)", async () => {
    const db = openDb(":memory:", 3)
    const realRepo = new Repo(db)
    try {
      getAppContextMock.mockReturnValueOnce({
        cfg: {
          reflectScanMs: 1,
          reflectLookbackMs: 1,
          reflectSettleMs: 1,
          reflectWindowMax: 1,
          reflectPromoteMs: 1,
          reflectPromoteMinEntries: 1,
          reflectPromoteMaxPerRun: 5,
          enabledChats: [],
          adminSurface: null,
        },
        repo: realRepo,
        configRepo: realRepo,
      } as never)
      const response = await GET()
      expect(response.status).toBe(200)
      const { data } = await response.json()
      expect(data).not.toHaveProperty("compactions")
      expect(data.config).not.toHaveProperty("compactMs")
      expect(data.config).not.toHaveProperty("compactMinEntries")
      expect(data.config.promoteMs).toBe(1)
    } finally {
      db.close()
    }
  })

  it("GET 返回服务端分页元数据并按 status 在 SQL 窗口内取摘要", async () => {
    const db = openDb(":memory:", 3)
    const realRepo = new Repo(db)
    try {
      for (const content of ["甲", "乙", "丙"]) {
        realRepo.insertReflectionEntry(
          "human-reflection",
          content,
          "human-reflection:qq:100:5",
          new Float32Array([1, 0, 0]),
          { channel: "qq", chatId: "100", question: "问", answer: "答" }
        )
      }
      getAppContextMock.mockReturnValueOnce({
        cfg: {
          reflectScanMs: 1,
          reflectLookbackMs: 1,
          reflectSettleMs: 1,
          reflectWindowMax: 1,
          reflectPromoteMs: 1,
          reflectPromoteMinEntries: 1,
          reflectPromoteMaxPerRun: 5,
          enabledChats: [],
          adminSurface: null,
        },
        repo: realRepo,
        configRepo: realRepo,
      } as never)
      const response = await GET(
        new Request("http://x/api/reflection?status=pending&page=2&pageSize=2")
      )
      expect(response.status).toBe(200)
      const { data } = await response.json()
      expect(data.pagination).toEqual({
        page: 2,
        pageSize: 2,
        total: 3,
        totalPages: 2,
      })
      expect(data.entries.map((e: { content: string }) => e.content)).toEqual([
        "甲",
      ])
    } finally {
      db.close()
    }
  })

  it("找不到异步任务时明确提示结果未知,不伪称任务失败", async () => {
    const response = await jobStatus(new Request("http://x"), {
      params: Promise.resolve({ id: "unknown" }),
    })
    expect(response.status).toBe(404)
    expect((await response.json()).error).toContain("执行结果无法确认")
  })
  it("promote failure returns 503 but still consumes its cursor", async () => {
    runPromoteMock.mockResolvedValue({
      considered: 2,
      promoted: 0,
      failed: true,
    })

    const response = await promote(emptyPost())

    expect(response.status).toBe(503)
    expectRequestId(response)
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "failed", httpStatus: 503 })
    )
    expect((await response.json()).error).toContain("反思升格失败")
    // 逐条失败由评审账本兜底,一轮正常结束就推进游标
    expect(setPromoteAtMock).toHaveBeenCalledOnce()
  })

  it("promote success records an accepted audit result", async () => {
    const response = await promote(emptyPost())

    expect(response.status).toBe(200)
    expectRequestId(response)
    expect(beginMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "reflection.promote" })
    )
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "accepted", httpStatus: 200 })
    )
    expect(setPromoteAtMock).toHaveBeenCalledOnce()
  })

  it("promote 部分失败时如实上报已升格条数", async () => {
    runPromoteMock.mockResolvedValue({
      considered: 3,
      promoted: 2,
      failed: true,
    })

    const response = await promote(emptyPost())

    expect(response.status).toBe(503)
    expect((await response.json()).error).toContain("已升格 2 条")
    expect(setPromoteAtMock).toHaveBeenCalledOnce()
  })

  it("promote 部分失败时将 503 如实持久化为 partial", async () => {
    const db = openDb(":memory:", 3)
    const auditRepo = new Repo(db)
    try {
      getAppContextMock.mockReturnValueOnce({
        cfg: {
          reflectPromoteMinEntries: 1,
          reflectPromoteMaxPerRun: 5,
          reflectNotifyAdmin: false,
          adminSurface: null,
        },
        repo: auditRepo,
        configRepo: auditRepo,
      } as never)
      runPromoteMock.mockResolvedValue({
        considered: 3,
        promoted: 2,
        failed: true,
      })

      const response = await promote(emptyPost())
      const requestId = expectRequestId(response)

      expect(response.status).toBe(503)
      expect(auditRepo.adminAudit.getByRequestId(requestId)).toMatchObject({
        action: "reflection.promote",
        route: "/api/reflection/promote",
        method: "POST",
        result: "partial",
        httpStatus: 503,
        detail: {},
      })
    } finally {
      db.close()
    }
  })

  it.each([
    ["approve", "approved"],
    ["reject", "rejected"],
  ] as const)(
    "%s status writes run under the KB mutation lock",
    async (action, status) => {
      const request = new Request("http://x", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: 7, action }),
      })

      const response = await PATCH(request as never)

      expect(response.status).toBe(200)
      expectRequestId(response)
      expect(beginMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: `reflection.${action}` })
      )
      expect(finishMock).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ result: "accepted", httpStatus: 200 })
      )
      expect(withKbMutationLockMock).toHaveBeenCalledOnce()
      expect(setReflectionStatusMock).toHaveBeenCalledWith(7, status)
    }
  )

  it.each([["PATCH", PATCH] as const, ["POST", POST] as const])(
    "批量%s审核复用锁与管理员审计",
    async (_method, handler) => {
      const response = await handler(
        new Request("http://x/api/reflection", {
          method: _method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: [7, 8], action: "approve" }),
        }) as never
      )
      expect(response.status).toBe(200)
      expectRequestId(response)
      expect(withKbMutationLockMock).toHaveBeenCalledOnce()
      expect(setReflectionStatusesMock).toHaveBeenCalledWith(
        [7, 8],
        "approved",
        "pending"
      )
      expect(beginMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: "reflection.batch.approve" })
      )
      expect(finishMock).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ result: "accepted", httpStatus: 200 })
      )
    }
  )

  it("批量审核检测到并发冲突时整批返回409且审计为rejected", async () => {
    setReflectionStatusesMock.mockReturnValueOnce({
      updatedIds: [],
      conflictIds: [8],
      missingIds: [],
    })
    const response = await PATCH(
      new Request("http://x/api/reflection", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [7, 8], action: "reject" }),
      }) as never
    )
    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain("刷新")
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "rejected", httpStatus: 409 })
    )
  })

  it("批量审核参数非法或空列表不执行审计/写入", async () => {
    const response = await PATCH(
      new Request("http://x/api/reflection", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [], action: "approve" }),
      }) as never
    )
    expect(response.status).toBe(400)
    expect(setReflectionStatusesMock).not.toHaveBeenCalled()
    expect(beginMock).not.toHaveBeenCalled()
  })

  it("status writes reject missing entries instead of creating orphan metadata", async () => {
    reflectionEntryDetailMock.mockReturnValue(null)

    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 404, action: "approve" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(404)
    expectRequestId(response)
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "rejected", httpStatus: 404 })
    )
    expect(setReflectionStatusMock).not.toHaveBeenCalled()
  })

  it("promote 走 promoteEntry(与定时升格同一路径)", async () => {
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(200)
    expectRequestId(response)
    expect(beginMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "reflection.entry_promote" })
    )
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "accepted", httpStatus: 200 })
    )
    expect(promoteEntryMock).toHaveBeenCalledWith({
      repo: expect.anything(),
      chunkId: 7,
      embed: expect.anything(),
    })
    // 手动路径复用 promoter.resolve() 包超时:裸 embed 会让 HTTP 请求一直等
    // 一个挂死的本地 embedding。断言的是「用默认 embed 超时常量包了裸 embed」,
    // 撤掉 resolve 或改错常量都会红。
    expect(withTimeoutFnMock).toHaveBeenCalledWith(
      DEFAULT_EMBED_TIMEOUT_MS,
      embedMock
    )
    expect((await response.json()).data).toMatchObject({
      id: 7,
      status: "promoted",
      file: "retrieval/faq/api-errors.md",
      already: false,
    })
  })

  it("promoteEntry 失败 → 4xx 且不带文件", async () => {
    promoteEntryMock.mockResolvedValue({
      ok: false,
      reason: "单元超长(600 > 500)",
    })
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(400)
    expectRequestId(response)
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "rejected", httpStatus: 400 })
    )
    expect((await response.json()).error).toContain("单元超长")
  })

  it("手动升格失败写 reviewNote 但不计次", async () => {
    const db = openDb(":memory:", 3)
    const realRepo = new Repo(db)
    const defaultContext = getAppContextMock.getMockImplementation()!
    try {
      const id = realRepo.insertKbEntry(
        "human-reflection",
        "FAQ",
        "human-reflection:qq:100:1",
        new Float32Array([1, 0, 0])
      )
      insertReflectionMeta(realRepo, id, "qq", "100", "问", "答", "approved")
      getAppContextMock.mockImplementation(
        () =>
          ({
            cfg: {
              reflectPromoteMinEntries: 1,
              reflectPromoteMaxPerRun: 5,
              reflectNotifyAdmin: false,
              adminSurface: null,
            },
            repo: realRepo,
            configRepo: realRepo,
          }) as never
      )
      promoteEntryMock.mockResolvedValue({
        ok: false,
        reason: "单元超长(600 > 500)",
      })
      for (let i = 0; i < 3; i++) {
        const response = await PATCH(
          new Request("http://x", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id, action: "promote" }),
          }) as never
        )
        expect(response.status).toBe(400)
      }
      const entry = realRepo.reflectionEntryDetail(id)
      expect(entry?.reviewNote).toBe("单元超长(600 > 500)")
      expect(entry?.reviewAttempts).toBe(0)
      expect(entry?.reviewState).toBeNull()
    } finally {
      getAppContextMock.mockImplementation(defaultContext)
      db.close()
    }
  })

  it("手动升格报条目不存在时不写账本", async () => {
    promoteEntryMock.mockResolvedValue({ ok: false, reason: "条目不存在" })
    const { repo } = getAppContextMock() as unknown as {
      repo: { recordPromoteFailure: ReturnType<typeof vi.fn> }
    }
    const response = await PATCH(
      new Request("http://x", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: 7, action: "promote" }),
      }) as never
    )
    expect(response.status).toBe(404)
    expect(repo.recordPromoteFailure).not.toHaveBeenCalled()
  })

  it("promoteEntry 报 already → 200 且 already 为真", async () => {
    promoteEntryMock.mockResolvedValue({
      ok: true,
      file: "",
      content: "FAQ",
      already: true,
    })
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({
      id: 7,
      status: "promoted",
      already: true,
    })
  })

  it("promoteEntry 报条目不存在 → 404", async () => {
    promoteEntryMock.mockResolvedValue({ ok: false, reason: "条目不存在" })
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(404)
  })

  it("promoteEntry 报内部一致性故障 → 409 而非 404/400", async () => {
    // 「目标文档不存在」含「不存在」三个字,但它指索引里有该 doc、磁盘上文件
    // 却丢了——是系统内部故障,不是条目 id 不存在。用子串判断会误报成 404,
    // 让操作员以为该条目不存在(本特性最不该撒的谎)。
    promoteEntryMock.mockResolvedValue({
      ok: false,
      reason: "目标文档不存在",
    })
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain("目标文档不存在")
  })

  it("promoteEntry 抛异常 → 500 且进错误总线", async () => {
    promoteEntryMock.mockRejectedValue(new Error("成文超时"))
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(500)
    expectRequestId(response)
    expect(finishMock).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ result: "failed", httpStatus: 500 })
    )
    // 定时路径超时会 emitErrorSafely,手动路径不能只在响应里说一声就完事。
    expect(emitErrorSafelyMock).toHaveBeenCalledOnce()
    expect(emitErrorSafelyMock.mock.calls[0][0]).toMatchObject({
      scope: "reflection-promote",
      userVisible: false,
    })
  })

  it("promoteEntry 抛异常时写固定文案 note,不计次", async () => {
    promoteEntryMock.mockRejectedValue(new Error("成文超时"))
    const { repo } = getAppContextMock() as unknown as {
      repo: { recordPromoteFailure: ReturnType<typeof vi.fn> }
    }
    const response = await PATCH(
      new Request("http://x", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: 7, action: "promote" }),
      }) as never
    )
    expect(response.status).toBe(500)
    expect(repo.recordPromoteFailure).toHaveBeenCalledWith(
      7,
      "手动升格调用异常(超时或 I/O),可重试",
      false,
      3
    )
  })

  it("记账本身抛错不盖掉原始错误", async () => {
    promoteEntryMock.mockRejectedValue(new Error("成文超时"))
    const { repo } = getAppContextMock() as unknown as {
      repo: { recordPromoteFailure: ReturnType<typeof vi.fn> }
    }
    repo.recordPromoteFailure.mockImplementationOnce(() => {
      throw new Error("db locked")
    })
    const response = await PATCH(
      new Request("http://x", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: 7, action: "promote" }),
      }) as never
    )
    expect(response.status).toBe(500)
    expect(emitErrorSafelyMock.mock.calls[0][0].err.message).toBe("成文超时")
  })

  it("立即升格的 candidatesBefore 与 considered 同口径", async () => {
    const base = {
      content: "c",
      channel: "qq",
      ts: 1,
      question: "q",
      answer: "a",
      reviewAttempts: 0,
      reviewNote: null,
    }
    reflectionEntriesMock.mockReturnValue([
      { ...base, id: 1, chatId: "100", status: "approved", reviewState: null },
      {
        ...base,
        id: 2,
        chatId: "100",
        status: "approved",
        reviewState: "accepted",
      },
      {
        ...base,
        id: 3,
        chatId: "100",
        status: "approved",
        reviewState: "declined",
      },
      {
        ...base,
        id: 4,
        chatId: "100",
        status: "approved",
        reviewState: "failed",
      },
      {
        ...base,
        id: 5,
        chatId: "0",
        status: "approved",
        reviewState: "legacy",
      },
      { ...base, id: 6, chatId: "0", status: "approved", reviewState: null },
      { ...base, id: 7, chatId: "100", status: "rejected", reviewState: null },
    ] as never)
    const response = await promote(emptyPost())
    expect(response.status).toBe(200)
    expect((await response.json()).data.candidatesBefore).toBe(2)
  })

  it("entry promote audit start failure prevents embedding and promotion", async () => {
    beginMock.mockImplementationOnce(() => {
      throw new Error("audit unavailable")
    })
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "promote" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(503)
    expectRequestId(response)
    expect(promoteEntryMock).not.toHaveBeenCalled()
    expect(withTimeoutFnMock).not.toHaveBeenCalled()
    expect(finishMock).not.toHaveBeenCalled()
  })

  it("status audit start failure prevents reflection reads and writes", async () => {
    beginMock.mockImplementationOnce(() => {
      throw new Error("audit unavailable")
    })
    const request = new Request("http://x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 7, action: "approve" }),
    })

    const response = await PATCH(request as never)

    expect(response.status).toBe(503)
    expectRequestId(response)
    expect(reflectionEntryDetailMock).not.toHaveBeenCalled()
    expect(setReflectionStatusMock).not.toHaveBeenCalled()
    expect(finishMock).not.toHaveBeenCalled()
  })

  it("promote audit start failure prevents reflection reads and promotion", async () => {
    beginMock.mockImplementationOnce(() => {
      throw new Error("audit unavailable")
    })

    const response = await promote(emptyPost())

    expect(response.status).toBe(503)
    expectRequestId(response)
    expect(reflectionEntriesMock).not.toHaveBeenCalled()
    expect(runPromoteMock).not.toHaveBeenCalled()
    expect(setPromoteAtMock).not.toHaveBeenCalled()
    expect(finishMock).not.toHaveBeenCalled()
  })
})
