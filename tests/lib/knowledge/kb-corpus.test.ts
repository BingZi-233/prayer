import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { listKbCorpusRelPaths } from "@/lib/knowledge/kb-corpus"

describe("listKbCorpusRelPaths 三种失败策略", () => {
  let dir: string
  let outside: string

  beforeEach(() => {
    dir = join(
      tmpdir(),
      `kb-corpus-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "ok.md"), "安全文件")
    outside = join(
      tmpdir(),
      `kb-corpus-secret-${Date.now()}-${Math.random().toString(36).slice(2)}.md`
    )
    writeFileSync(outside, "不应入库")
    symlinkSync(outside, join(dir, "leak.md"))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(outside, { force: true })
  })

  it("skip: 跳过不安全文件,complete=false,仍列出安全文件", () => {
    const listed = listKbCorpusRelPaths(dir, { onUnsafe: "skip" })
    expect(listed.files).toEqual(["ok.md"])
    expect(listed.complete).toBe(false)
    expect(listed.unsafe).toEqual([
      expect.objectContaining({ path: "leak.md", kind: "unsafe-path" }),
    ])
  })

  it("issue: 列出安全文件并记录 unsafe,不抛错", () => {
    const listed = listKbCorpusRelPaths(dir, { onUnsafe: "issue" })
    expect(listed.files).toEqual(["ok.md"])
    expect(listed.complete).toBe(false)
    expect(listed.unsafe).toEqual([
      expect.objectContaining({ path: "leak.md", kind: "unsafe-path" }),
    ])
  })

  it("throw: 遇到不安全文件立即抛错", () => {
    expect(() => listKbCorpusRelPaths(dir, { onUnsafe: "throw" })).toThrow(
      /知识库路径不安全: leak\.md/
    )
  })
})

describe("listKbCorpusRelPaths 根目录是 symlink", () => {
  let dir: string
  let actual: string
  let linked: string

  beforeEach(() => {
    dir = join(
      tmpdir(),
      `kb-corpus-root-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    actual = join(dir, "actual")
    linked = join(dir, "linked")
    mkdirSync(actual, { recursive: true })
    writeFileSync(join(actual, "ok.md"), "当前内容")
    symlinkSync(actual, linked, "dir")
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("skip: 返回空列表且 complete=false,不抛错", () => {
    const listed = listKbCorpusRelPaths(linked, { onUnsafe: "skip" })
    expect(listed.files).toEqual([])
    expect(listed.complete).toBe(false)
    expect(listed.unsafe[0]?.kind).toBe("symlink")
  })

  it("issue: 记入 unsafe,不抛错", () => {
    const listed = listKbCorpusRelPaths(linked, { onUnsafe: "issue" })
    expect(listed.files).toEqual([])
    expect(listed.unsafe[0]).toMatchObject({
      kind: "symlink",
      scope: "root",
    })
  })

  it("throw: 立刻抛错", () => {
    expect(() => listKbCorpusRelPaths(linked, { onUnsafe: "throw" })).toThrow(
      "知识库根目录必须是非 symlink 目录"
    )
  })
})

describe("listKbCorpusRelPaths 根目录不存在", () => {
  const missing = join(
    tmpdir(),
    `kb-corpus-missing-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )

  it("skip: 与 ingest 历史行为一致,抛出 ENOENT", () => {
    expect(() => listKbCorpusRelPaths(missing, { onUnsafe: "skip" })).toThrow(
      /ENOENT|no such file/i
    )
  })

  it("issue: 记入 unsafe,不抛错", () => {
    const listed = listKbCorpusRelPaths(missing, { onUnsafe: "issue" })
    expect(listed.files).toEqual([])
    expect(listed.complete).toBe(false)
    expect(listed.unsafe[0]).toMatchObject({
      kind: "missing",
      scope: "root",
    })
  })

  it("throw: 立刻抛错", () => {
    expect(() => listKbCorpusRelPaths(missing, { onUnsafe: "throw" })).toThrow(
      /ENOENT|no such file/i
    )
  })
})
