import {
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { migrateRuntimeDirs } from "@/lib/core/data-layout"

describe("migrateRuntimeDirs", () => {
  let root: string | undefined

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  function makeRoot(): string {
    root = join(tmpdir(), `prayer-layout-${Date.now()}-${Math.random()}`)
    mkdirSync(root, { recursive: true })
    return root
  }

  it("moves legacy kb and logs into data", () => {
    const cwd = makeRoot()
    mkdirSync(join(cwd, "docs/kb/retrieval"), { recursive: true })
    writeFileSync(join(cwd, "docs/kb/retrieval/a.md"), "hello")
    mkdirSync(join(cwd, "logs"))
    writeFileSync(join(cwd, "logs/pm2-out.log"), "log")

    const result = migrateRuntimeDirs({ cwd })

    expect(result.moved).toEqual(["data/kb", "data/logs"])
    expect(readFileSync(join(cwd, "data/kb/retrieval/a.md"), "utf8")).toBe(
      "hello"
    )
    expect(readFileSync(join(cwd, "data/logs/pm2-out.log"), "utf8")).toBe("log")
    expect(() => lstatSync(join(cwd, "docs/kb"))).toThrow()
    expect(() => lstatSync(join(cwd, "logs"))).toThrow()
    expect(migrateRuntimeDirs({ cwd }).moved).toEqual([])
  })

  it("keeps an existing destination file and still moves the rest", () => {
    const cwd = makeRoot()
    mkdirSync(join(cwd, "data/kb"), { recursive: true })
    writeFileSync(join(cwd, "data/kb/keep.md"), "new")
    mkdirSync(join(cwd, "docs/kb"), { recursive: true })
    writeFileSync(join(cwd, "docs/kb/keep.md"), "old")
    writeFileSync(join(cwd, "docs/kb/extra.md"), "extra")

    const result = migrateRuntimeDirs({ cwd })

    expect(readFileSync(join(cwd, "data/kb/keep.md"), "utf8")).toBe("new")
    expect(readFileSync(join(cwd, "data/kb/extra.md"), "utf8")).toBe("extra")
    expect(result.skipped).toContainEqual({
      path: "docs/kb/keep.md",
      reason: "dest-exists",
    })
    expect(result.moved).toContain("data/kb/extra.md")
  })

  it("does not follow a symlinked legacy directory", () => {
    const cwd = makeRoot()
    const outside = join(cwd, "outside")
    mkdirSync(outside)
    writeFileSync(join(outside, "secret.md"), "secret")
    mkdirSync(join(cwd, "docs"))
    symlinkSync(outside, join(cwd, "docs/kb"))

    const result = migrateRuntimeDirs({ cwd })

    expect(result.moved).toEqual([])
    expect(result.skipped).toContainEqual({
      path: "docs/kb",
      reason: "symlink",
    })
    expect(readFileSync(join(outside, "secret.md"), "utf8")).toBe("secret")
    expect(() => lstatSync(join(cwd, "data/kb"))).toThrow()
  })
})
