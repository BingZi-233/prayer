import { lstatSync, readdirSync, realpathSync, unlinkSync } from "node:fs"
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path"
import {
  daysAgo,
  DEFAULT_RETENTION_POLICY,
  validateClock,
  validateDays,
} from "./tables.ts"

export type TranscriptRetentionReport = Readonly<{
  root: string
  available: boolean
  cutoff: number
  files: number
  bytes: number
  candidates: number
  candidateBytes: number
  errors: number
}>

export type TranscriptRetentionApplyResult = Readonly<{
  before: TranscriptRetentionReport
  deleted: number
  deletedBytes: number
  after: TranscriptRetentionReport
}>

function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return (
    rel !== "" &&
    !isAbsolute(rel) &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`)
  )
}

function allowedSystemAlias(path: string, target: string): boolean {
  // macOS exposes these stable OS aliases on many developer machines. They
  // are not operator-selected transcript links; accepting only these exact
  // mappings keeps normal tmpdir paths usable without allowing arbitrary
  // intermediate symlinks.
  if (process.platform !== "darwin") return false
  return (
    (path === "/tmp" && target === "/private/tmp") ||
    (path === "/var" && target === "/private/var")
  )
}

/** Resolve an explicitly supplied directory without following a symlink root. */
function safeTranscriptRoot(rootInput: string): string | null {
  const lexical = resolve(rootInput)
  try {
    // lstat-ing only the final directory is insufficient: an intermediate
    // component can be a symlink to an unrelated tree while the final path
    // itself looks like an ordinary directory. Walk every existing component
    // and fail closed before realpath/readdir can follow one.
    const root = parse(lexical).root
    if (lexical === root) return null
    let current = root
    for (const part of relative(root, lexical).split(sep)) {
      if (!part) continue
      current = join(current, part)
      const stat = lstatSync(current)
      if (stat.isSymbolicLink()) {
        const target = realpathSync(current)
        if (!allowedSystemAlias(current, target)) return null
      }
    }
    const stat = lstatSync(lexical)
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null
    return realpathSync(lexical)
  } catch {
    return null
  }
}

type TranscriptScan = {
  files: number
  bytes: number
  candidates: number
  candidateBytes: number
  errors: number
  paths: { path: string; bytes: number }[]
}

function scanTranscripts(rootInput: string, cutoff: number): TranscriptScan {
  const root = safeTranscriptRoot(rootInput)
  if (!root) {
    return {
      files: 0,
      bytes: 0,
      candidates: 0,
      candidateBytes: 0,
      errors: 1,
      paths: [],
    }
  }
  const stack = [root]
  const paths: { path: string; bytes: number }[] = []
  let files = 0
  let bytes = 0
  let candidates = 0
  let candidateBytes = 0
  let errors = 0
  while (stack.length) {
    const dir = stack.pop()!
    try {
      const canonicalDir = realpathSync(dir)
      if (canonicalDir !== dir) {
        errors++
        continue
      }
    } catch {
      errors++
      continue
    }
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      errors++
      continue
    }
    for (const entry of entries) {
      const path = resolve(dir, entry.name)
      if (!inside(root, path)) {
        errors++
        continue
      }
      let stat
      try {
        stat = lstatSync(path)
      } catch {
        errors++
        continue
      }
      if (stat.isSymbolicLink()) {
        errors++
        continue
      }
      try {
        const canonical = realpathSync(path)
        const withinRoot = canonical === root || inside(root, canonical)
        if (canonical !== path || !withinRoot) {
          errors++
          continue
        }
      } catch {
        errors++
        continue
      }
      if (stat.isDirectory()) {
        stack.push(path)
        continue
      }
      if (!stat.isFile() || !entry.name.endsWith(".jsonl")) continue
      files++
      bytes += stat.size
      if (stat.mtimeMs < cutoff) {
        candidates++
        candidateBytes += stat.size
        paths.push({ path, bytes: stat.size })
      }
    }
  }
  return { files, bytes, candidates, candidateBytes, errors, paths }
}

export function inspectTranscriptRetention(
  root: string,
  now = Date.now(),
  retentionDays: number = DEFAULT_RETENTION_POLICY.transcriptsDays
): TranscriptRetentionReport {
  validateClock(now)
  validateDays(retentionDays, "transcriptsDays")
  const cutoff = daysAgo(now, retentionDays)
  const scan = scanTranscripts(root, cutoff)
  const canonicalRoot = safeTranscriptRoot(root)
  return {
    root: canonicalRoot ?? resolve(root),
    // Partial scans are not safe for deletion: an unreadable directory or a
    // symlink may hide files that the operator believes were retained.
    available: canonicalRoot !== null && scan.errors === 0,
    cutoff,
    files: scan.files,
    bytes: scan.bytes,
    candidates: scan.candidates,
    candidateBytes: scan.candidateBytes,
    errors: scan.errors,
  }
}

/** Delete only old regular JSONL files under the explicitly supplied root. */
export function applyTranscriptRetention(
  root: string,
  now = Date.now(),
  retentionDays: number = DEFAULT_RETENTION_POLICY.transcriptsDays
): TranscriptRetentionApplyResult {
  validateClock(now)
  validateDays(retentionDays, "transcriptsDays")
  const before = inspectTranscriptRetention(root, now, retentionDays)
  if (!before.available) {
    return { before, deleted: 0, deletedBytes: 0, after: before }
  }
  const cutoff = before.cutoff
  let deleted = 0
  let deletedBytes = 0
  let realRoot: string
  try {
    realRoot = safeTranscriptRoot(root) ?? ""
    if (!realRoot) throw new Error("unsafe transcript root")
  } catch {
    return { before, deleted, deletedBytes, after: before }
  }
  const scan = scanTranscripts(realRoot, cutoff)
  if (scan.errors > 0) {
    const after = inspectTranscriptRetention(realRoot, now, retentionDays)
    return { before, deleted: 0, deletedBytes: 0, after }
  }
  for (const candidate of scan.paths) {
    try {
      const stat = lstatSync(candidate.path)
      const canonical = realpathSync(candidate.path)
      if (
        stat.isFile() &&
        !stat.isSymbolicLink() &&
        stat.mtimeMs < cutoff &&
        inside(realRoot, canonical)
      ) {
        unlinkSync(candidate.path)
        deleted++
        deletedBytes += stat.size
      }
    } catch {
      // A concurrent rotation/removal is harmless; the post-scan reports it.
    }
  }
  return {
    before,
    deleted,
    deletedBytes,
    after: inspectTranscriptRetention(realRoot, now, retentionDays),
  }
}
