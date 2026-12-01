import type Database from "better-sqlite3"
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from "./registry.ts"
import { runMigrationPlan } from "./runner.ts"

export function migrateDatabase(
  db: Database.Database,
  dim: number,
  targetVersion = CURRENT_SCHEMA_VERSION
): void {
  runMigrationPlan(db, MIGRATIONS, { dim }, targetVersion)
}

export { CURRENT_SCHEMA_VERSION, MIGRATIONS } from "./registry.ts"
export { readUserVersion, runMigrationPlan } from "./runner.ts"
export { migrateLegacySessionKeys } from "./v2-upgrade.ts"
export { ensureQuestionTopicUnique } from "./v3-v8.ts"
