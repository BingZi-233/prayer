import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { NextResponse } from "next/server"
import { getAppContext } from "@/lib/core/app-context"
import { ok, fail, safeApiError } from "@/lib/core/api"
import {
  PluginManager,
  type MarketplaceInfo,
} from "@/lib/model/plugins/manager"

interface LocalCatalogPlugin {
  name: string
  description?: string
  marketplace: string
  repoOrPath: string
}

function readLocalCatalog(): LocalCatalogPlugin[] {
  try {
    const raw = JSON.parse(
      readFileSync(
        resolve(process.cwd(), ".claude-plugin/marketplace.json"),
        "utf8"
      )
    ) as {
      name?: string
      plugins?: { name?: string; description?: string }[]
    }
    const marketplace = typeof raw.name === "string" ? raw.name : "prayer-local"
    const repoOrPath = process.cwd()
    return (raw.plugins ?? [])
      .filter(
        (p): p is { name: string; description?: string } =>
          typeof p.name === "string" && p.name.length > 0
      )
      .map((p) => ({
        name: p.name,
        description: p.description,
        marketplace,
        repoOrPath,
      }))
  } catch {
    return []
  }
}

export async function GET(): Promise<NextResponse> {
  try {
    const { cfg } = getAppContext()
    let marketplaces: MarketplaceInfo[] = []
    try {
      marketplaces = await new PluginManager(
        cfg.claudeConfigDir
      ).listMarketplaces()
    } catch {
      // CLI 未配置 marketplace 时降级为空，不影响本地目录推荐展示
    }
    return NextResponse.json(
      ok({
        marketplaces,
        localCatalog: readLocalCatalog(),
      })
    )
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}
