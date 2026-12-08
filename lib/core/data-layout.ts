// 运行时目录集中在 data/ 下。旧位置只在启动时迁入，目标已存在的文件不覆盖。
// .env 留在仓库根目录，不在这里。
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
} from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

export const KB_DIR = "data/kb"
export const LOG_DIR = "data/logs"
export const KB_AUDIT_DIR = "data/kb-audit"
export const KB_ARTIFACTS_DIR = "data/kb-artifacts"

/** 旧路径 → data/ 下的新路径。只搬目录树，不跟随符号链接。 */
export const LEGACY_RUNTIME_DIRS = [
  { from: "docs/kb", to: KB_DIR },
  { from: "docs/kb-audit", to: KB_AUDIT_DIR },
  { from: "logs", to: LOG_DIR },
  { from: ".kb-artifacts", to: KB_ARTIFACTS_DIR },
] as const

export type RuntimeDirSkip = { path: string; reason: string }

export type RuntimeDirMigration = {
  /** 相对 cwd 的新路径 */
  moved: string[]
  skipped: RuntimeDirSkip[]
}

function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error
    ? String(error.code)
    : ""
}

function movePath(
  from: string,
  to: string,
  cwd: string,
  result: RuntimeDirMigration
): void {
  let stat: ReturnType<typeof lstatSync>
  try {
    stat = lstatSync(from)
  } catch (error) {
    if (errorCode(error) === "ENOENT") return
    throw error
  }
  const rel = relative(cwd, from)
  if (stat.isSymbolicLink()) {
    result.skipped.push({ path: rel, reason: "symlink" })
    return
  }

  let destStat: ReturnType<typeof lstatSync> | undefined
  try {
    destStat = lstatSync(to)
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error
  }
  if (destStat?.isSymbolicLink()) {
    result.skipped.push({ path: rel, reason: "dest-symlink" })
    return
  }

  if (stat.isDirectory()) {
    if (!destStat) {
      mkdirSync(dirname(to), { recursive: true })
      renameSync(from, to)
      result.moved.push(relative(cwd, to))
      return
    }
    if (!destStat.isDirectory()) {
      result.skipped.push({ path: rel, reason: "dest-not-dir" })
      return
    }
    for (const name of readdirSync(from)) {
      movePath(join(from, name), join(to, name), cwd, result)
    }
    try {
      rmdirSync(from)
    } catch {
      // 冲突或符号链接还留在旧目录里。
    }
    return
  }

  if (!stat.isFile()) {
    result.skipped.push({ path: rel, reason: "not-file" })
    return
  }
  if (destStat) {
    result.skipped.push({ path: rel, reason: "dest-exists" })
    return
  }
  mkdirSync(dirname(to), { recursive: true })
  renameSync(from, to)
  result.moved.push(relative(cwd, to))
}

/** 把旧的知识库、日志和本地产物目录迁到 data/。重复调用是安全的。 */
export function migrateRuntimeDirs(options?: {
  cwd?: string
}): RuntimeDirMigration {
  const cwd = resolve(options?.cwd ?? process.cwd())
  const result: RuntimeDirMigration = { moved: [], skipped: [] }
  for (const { from, to } of LEGACY_RUNTIME_DIRS) {
    movePath(resolve(cwd, from), resolve(cwd, to), cwd, result)
  }
  return result
}

/** 进程入口使用：迁移，并在确实移动了路径时打一行日志。 */
export function bootRuntimeDirs(options?: {
  cwd?: string
}): RuntimeDirMigration {
  const result = migrateRuntimeDirs(options)
  for (const path of result.moved) {
    console.log(`[data] 已迁移到 ${path}`)
  }
  for (const item of result.skipped) {
    console.warn(`[data] 未迁移 ${item.path}（${item.reason}）`)
  }
  return result
}
