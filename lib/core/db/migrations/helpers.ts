import Database from "better-sqlite3"

export function tableExists(db: Database.Database, name: string): boolean {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?")
    .get(name) as { ok: number } | undefined
  return !!row
}

export function tableColumns(
  db: Database.Database,
  table: string
): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as {
    name: string
  }[]
  return new Set(rows.map((r) => r.name))
}

export function columnType(
  db: Database.Database,
  table: string,
  col: string
): string | undefined {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as {
    name: string
    type: string
  }[]
  return rows.find((r) => r.name === col)?.type
}
