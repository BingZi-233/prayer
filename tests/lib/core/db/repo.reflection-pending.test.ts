import { describe, it, expect, beforeEach } from "vitest"
import { openDb } from "@/lib/core/db/index"
import { Repo } from "@/lib/core/db/repo"
import { KB_SEARCH_SQL, kbSearchSql } from "@/lib/core/db/kb-sql"

let db: ReturnType<typeof openDb>
let repo: Repo
const vec = () => new Float32Array([1, 0, 0])

function addPending(content = "待审条目") {
  return repo.insertReflectionEntry(
    "human-reflection",
    content,
    "human-reflection:qq:100:5",
    vec(),
    { channel: "qq", chatId: "100", question: "q", answer: "a" }
  )
}

beforeEach(() => {
  db = openDb(":memory:", 3)
  repo = new Repo(db)
})

describe("反思默认待审", () => {
  it("insertReflectionEntry 落 pending,带 meta", () => {
    const id = addPending()
    expect(repo.reflectionEntryDetail(id)).toMatchObject({
      status: "pending",
      question: "q",
      answer: "a",
      chatId: "100",
    })
  })

  it("searchKb 默认不命中 pending,includePending 命中", () => {
    addPending("待审条目")
    expect(repo.searchKb(vec(), 10)).toHaveLength(0)
    expect(
      repo.searchKb(vec(), 10, { includePending: true }).map((h) => h.content)
    ).toEqual(["待审条目"])
  })

  it("approve 后可检索", () => {
    const id = addPending()
    repo.setReflectionStatus(id, "approved")
    expect(repo.searchKb(vec(), 10)).toHaveLength(1)
  })

  it("kbSearchSql:KB_SEARCH_SQL 即 includePending=false 变体", () => {
    expect(KB_SEARCH_SQL).toBe(kbSearchSql({ includePending: false }))
    expect(kbSearchSql({ includePending: true })).not.toContain("'pending'")
    expect(KB_SEARCH_SQL).toContain("'pending'")
  })

  it("原子落库:向量写入失败时不留孤儿 chunk / meta", () => {
    expect(() =>
      repo.insertReflectionEntry(
        "human-reflection",
        "坏向量",
        "human-reflection:qq:100:5",
        new Float32Array([1, 0]), // 维度不符 → kb_vec 插入失败
        { channel: "qq", chatId: "100", question: "q", answer: "a" }
      )
    ).toThrow()
    expect(repo.kbTotals()).toEqual({ chunks: 0, vecs: 0 })
    expect(db.prepare("SELECT COUNT(*) n FROM reflection_meta").get()).toEqual({
      n: 0,
    })
  })

  it("promoteReflection 拒绝 pending", () => {
    const id = addPending()
    expect(repo.promoteReflection(id).ok).toBe(false)
    repo.setReflectionStatus(id, "approved")
    expect(repo.promoteReflection(id).ok).toBe(true)
  })

  it("countReflectionsByStatus 与 status 过滤", () => {
    const a = addPending("甲")
    addPending("乙")
    const c = addPending("丙")
    repo.setReflectionStatus(a, "approved")
    repo.setReflectionStatus(c, "rejected")
    // 无 meta 的旧条目视为 approved
    repo.insertKbEntry(
      "human-reflection",
      "旧",
      "human-reflection:qq:1:1",
      vec()
    )
    expect(repo.countReflectionsByStatus()).toEqual({
      pending: 1,
      approved: 2,
      rejected: 1,
      promoted: 0,
      history: 0,
    })
    const pend = repo.reflectionEntrySummaries(300, 200, 500, "pending")
    expect(pend.map((e) => e.content)).toEqual(["乙"])
    expect(
      repo.reflectionEntrySummaries(300, 200, 500, "approved")
    ).toHaveLength(2)
    expect(repo.reflectionEntrySummaries(300, 200, 500)).toHaveLength(4)
  })

  it("摘要分页保持稳定顺序", () => {
    addPending("甲")
    addPending("乙")
    addPending("丙")
    expect(
      repo.reflectionEntrySummaries(300, 200, 2, "pending", 0)
    ).toHaveLength(2)
    expect(
      repo
        .reflectionEntrySummaries(300, 200, 2, "pending", 2)
        .map((e) => e.content)
    ).toEqual(["甲"])
  })

  it("已完成升格评审的条目归入历史筛选", () => {
    const declined = addPending("评审未通过")
    repo.setReflectionStatus(declined, "approved")
    repo.setReviewState(declined, "declined")
    const failed = addPending("升格失败")
    repo.setReflectionStatus(failed, "approved")
    repo.setReviewState(failed, "failed")

    expect(repo.countReflectionsByStatus()).toMatchObject({
      approved: 0,
      history: 2,
    })
    expect(
      repo.reflectionEntrySummaries(300, 200, 10, "approved")
    ).toHaveLength(0)
    expect(
      repo
        .reflectionEntrySummaries(300, 200, 10, "history")
        .map((e) => e.content)
    ).toEqual(["升格失败", "评审未通过"])
  })

  it("批量审核在 BEGIN IMMEDIATE 内一次提交,并拒绝并发冲突的部分提交", () => {
    const a = addPending("甲")
    const b = addPending("乙")
    expect(repo.setReflectionStatuses([a, b], "approved", "pending")).toEqual({
      updatedIds: [a, b],
      conflictIds: [],
      missingIds: [],
    })
    expect(repo.countReflectionsByStatus().pending).toBe(0)

    const c = addPending("丙")
    const d = addPending("丁")
    repo.setReflectionStatus(c, "rejected")
    const result = repo.setReflectionStatuses([d, c], "approved", "pending")
    expect(result.updatedIds).toEqual([])
    expect(result.conflictIds).toEqual([c])
    expect(result.missingIds).toEqual([])
    expect(repo.reflectionEntryDetail(d)?.status).toBe("pending")
    expect(repo.reflectionEntryDetail(c)?.status).toBe("rejected")
  })

  it("批量审核找不到条目时不创建孤儿 meta", () => {
    const result = repo.setReflectionStatuses([99999], "approved", "pending")
    expect(result).toEqual({
      updatedIds: [],
      conflictIds: [],
      missingIds: [99999],
    })
    expect(db.prepare("SELECT COUNT(*) n FROM reflection_meta").get()).toEqual({
      n: 0,
    })
  })

  it("状态分页与未知状态归一化后的计数口径一致", () => {
    const id = repo.insertKbEntry(
      "human-reflection",
      "未知状态",
      "human-reflection:qq:100:5",
      vec()
    )
    repo.insertReflectionMeta(id, "qq", "100", "q", "a", "approved")
    db.prepare("UPDATE reflection_meta SET status = 'future'").run()

    expect(repo.countReflectionsByStatus().approved).toBe(1)
    expect(
      repo
        .reflectionEntrySummaries(300, 200, 10, "approved")
        .map((entry) => entry.content)
    ).toEqual(["未知状态"])
  })
})
