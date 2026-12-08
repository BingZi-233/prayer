import { describe, it, expect, beforeEach } from "vitest"
import { openDb } from "@/lib/core/db/index"
import { Repo } from "@/lib/core/db/repo"
import { bus } from "@/lib/core/bus"
import { KB_TOOL_DESC, runKbSearch } from "@/lib/knowledge/kb"

let repo: Repo

beforeEach(() => {
  bus.removeAllListeners()
  repo = new Repo(openDb(":memory:", 3))
})

describe("KB_TOOL_DESC", () => {
  it("政策文档要查 kb_search,实时价格改走 packy", () => {
    expect(KB_TOOL_DESC).toContain("必须调用")
    expect(KB_TOOL_DESC).toContain("改调 packy")
    expect(KB_TOOL_DESC).not.toContain(
      "回答任何产品、业务、接入配置、故障排查等事实性问题前必须先调用"
    )
  })
})

describe("runKbSearch", () => {
  it("检索命中片段文本", async () => {
    const fakeEmbed = async () => new Float32Array([1, 0, 0])
    const id = repo.insertKbChunk("faq.md", "退货 7 天内", "faq")
    repo.insertKbVec(id, new Float32Array([1, 0, 0]))
    const text = await runKbSearch(repo, fakeEmbed, "退货")
    expect(text).toContain("退货 7 天内")
  })

  it("无命中返回占位文案", async () => {
    const fakeEmbed = async () => new Float32Array([0, 1, 0])
    const text = await runKbSearch(repo, fakeEmbed, "无关")
    expect(text).toBe("知识库无相关内容。")
  })

  it("大量待审或已驳回反思占据近邻时仍能扩容命中正式知识库并脱敏", async () => {
    const fakeEmbed = async () => new Float32Array([1, 0, 0])
    // 先插入 12 条同向量的待审反思，测试 overfetch 不会被前 5 条全过滤饿死
    for (let i = 0; i < 12; i++) {
      repo.insertReflectionEntry(
        "human-reflection",
        `待审噪声 ${i}`,
        `human-reflection:qq:1:${i + 1}`,
        new Float32Array([1, 0, 0]),
        { channel: "qq", chatId: "1", question: "q", answer: "a" }
      )
    }
    repo.insertKbEntry(
      "faq.md",
      "接入需配置代理(勿提科学上网)与令牌 sk-1234567890abcdef1234",
      "faq.md",
      new Float32Array([1, 0, 0])
    )
    const text = await runKbSearch(repo, fakeEmbed, "怎么接入")
    expect(text).toContain("接入需配置代理")
    expect(text).not.toContain("科学上网")
    expect(text).not.toContain("sk-1234567890abcdef1234")
  })
})

describe("searchBaseKb", () => {
  it("命中带 doc 相对路径,且排除反思条目", () => {
    repo.insertKbEntry(
      "retrieval/faq/refund.md",
      "退货 7 天内",
      "retrieval/faq/refund.md",
      new Float32Array([1, 0, 0])
    )
    const refl = repo.insertKbEntry(
      "human-reflection",
      "反思条目",
      "human-reflection:1:1",
      new Float32Array([1, 0, 0])
    )

    const hits = repo.searchBaseKb(new Float32Array([1, 0, 0]), 5)

    expect(hits.map((h) => h.doc)).toEqual(["retrieval/faq/refund.md"])
    expect(hits.every((h) => h.id !== refl)).toBe(true)
  })
})
