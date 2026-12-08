import { bootRuntimeDirs } from "../lib/core/data-layout.ts"
import { openDb } from "../lib/core/db/index.ts"
import { canonicalDbPath } from "../lib/core/db/path.ts"
import { Repo } from "../lib/core/db/repo.ts"
import { runIngest } from "../lib/knowledge/ingest.ts"

export {
  chunkText,
  runIngest,
  type IngestResult,
} from "../lib/knowledge/ingest.ts"

async function main(): Promise<void> {
  bootRuntimeDirs()
  // kb 灌库 CLI:只需 DB_PATH(缺省同 config-store 默认),不依赖其他 env
  const db = openDb(canonicalDbPath(process.env.DB_PATH ?? "./data/agent.db"))
  const repo = new Repo(db)
  const results = await runIngest(repo)
  for (const r of results) console.log(`ingested ${r.file}: ${r.chunks} chunks`)
  db.close()
}

// 直接运行时执行(vitest import 时不执行);失败给出明确退出码而非 unhandled rejection
if (process.argv[1]?.endsWith("ingest.ts")) {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
