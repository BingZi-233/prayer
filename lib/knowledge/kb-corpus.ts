import { lstatSync, readdirSync } from "node:fs"
import { join, resolve, sep } from "node:path"
import { isKbIngestibleRelPath, safeKbAbsAt } from "./kb-path.ts"

export type KbCorpusUnsafeStrategy = "skip" | "issue" | "throw"

export interface KbCorpusUnsafe {
  path: string
  reason: string
  /** 根目录本身不合法,还是单个相对路径不合法。 */
  scope: "root" | "file"
  kind: "missing" | "symlink" | "not-dir" | "unlistable" | "unsafe-path"
}

export interface ListKbCorpusResult {
  root: string
  files: string[]
  unsafe: KbCorpusUnsafe[]
  /** 发现快照完整、可据此 prune。根非法或任一文件被跳过/报 issue 则为 false。 */
  complete: boolean
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

function posixRel(entry: string | Buffer): string {
  return String(entry).split(sep).join("/")
}

/**
 * 列出知识库根下的安全相对路径。三种失败策略显式传入:
 * - skip: 跳过不安全项并标 complete=false(ingest:关闭 prune)
 * - issue: 记入 unsafe 后继续(freshness)
 * - throw: 立刻抛错(audit)
 */
export function listKbCorpusRelPaths(
  rootInput: string,
  opts: {
    onUnsafe: KbCorpusUnsafeStrategy
    accept?: (rel: string) => boolean
    sort?: boolean
    /** throw 策略报错文案前缀(audit 传「知识库审计」保持原文案)。 */
    label?: string
  }
): ListKbCorpusResult {
  const label = opts.label ?? "知识库"
  const accept = opts.accept ?? isKbIngestibleRelPath
  const root = resolve(/* turbopackIgnore: true */ rootInput)
  const empty = (unsafe: KbCorpusUnsafe[]): ListKbCorpusResult => ({
    root,
    files: [],
    unsafe,
    complete: false,
  })

  let rootStat: ReturnType<typeof lstatSync>
  try {
    rootStat = lstatSync(root)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    // ingest 对缺失根目录历来抛错(不是跳过);freshness 记 issue;audit 抛错。
    if (opts.onUnsafe === "issue") {
      return empty([
        { path: rootInput, reason, scope: "root", kind: "missing" },
      ])
    }
    throw error
  }
  if (rootStat.isSymbolicLink()) {
    return applyUnsafe(
      opts.onUnsafe,
      {
        path: rootInput,
        reason: `${label}根目录必须是非 symlink 目录`,
        scope: "root",
        kind: "symlink",
      },
      empty
    )
  }
  if (!rootStat.isDirectory()) {
    return applyUnsafe(
      opts.onUnsafe,
      {
        path: rootInput,
        reason: `${label}根目录必须是非 symlink 目录`,
        scope: "root",
        kind: "not-dir",
      },
      empty
    )
  }

  let entries: string[]
  try {
    entries = readdirSync(/* turbopackIgnore: true */ root, {
      recursive: true,
    }).map(posixRel)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (opts.onUnsafe === "issue") {
      return empty([
        { path: rootInput, reason, scope: "root", kind: "unlistable" },
      ])
    }
    throw error
  }

  const candidates = entries.filter(accept)
  if (opts.sort) candidates.sort()

  const files: string[] = []
  const unsafe: KbCorpusUnsafe[] = []
  for (const rel of candidates) {
    const abs = join(/* turbopackIgnore: true */ root, rel)
    if (safeKbAbsAt(root, rel) === null || !isRegularFile(abs)) {
      const item: KbCorpusUnsafe = {
        path: rel,
        reason: "路径包含符号链接、越界或不是普通文件",
        scope: "file",
        kind: "unsafe-path",
      }
      if (opts.onUnsafe === "throw")
        throw new Error(`${label}路径不安全: ${rel}`)
      unsafe.push(item)
      continue
    }
    files.push(rel)
  }
  return {
    root,
    files,
    unsafe,
    complete: unsafe.length === 0,
  }
}

function applyUnsafe(
  strategy: KbCorpusUnsafeStrategy,
  item: KbCorpusUnsafe,
  empty: (unsafe: KbCorpusUnsafe[]) => ListKbCorpusResult
): ListKbCorpusResult {
  if (strategy === "throw") throw new Error(item.reason)
  return empty([item])
}
