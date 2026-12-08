import { NextRequest, NextResponse } from "next/server"
import { getAppContext } from "@/lib/core/app-context"
import { ok, fail, safeApiError } from "@/lib/core/api"
import { embed } from "@/lib/model/embed"
import { DEFAULT_KB_SEARCH_MAX_DISTANCE } from "@/lib/knowledge/kb"

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim()
    if (!q) {
      return NextResponse.json(fail("请输入待测试的检索问题"), { status: 400 })
    }
    const rawTopK = Number(req.nextUrl.searchParams.get("topK") ?? "6")
    const topK = Number.isFinite(rawTopK)
      ? Math.min(20, Math.max(1, Math.floor(rawTopK)))
      : 6

    const { repo, cfg } = getAppContext()
    const vec = await embed(q.slice(0, 1000))
    const rawHits = repo.searchKb(vec, topK)
    const prefetchMaxDistance = cfg.kbPrefetchMaxDistance
    const toolMaxDistance = DEFAULT_KB_SEARCH_MAX_DISTANCE

    const hits = rawHits.map((h) => ({
      id: h.id,
      content: h.content,
      source: h.source,
      distance: Number(h.distance.toFixed(4)),
      withinPrefetchThreshold: h.distance <= prefetchMaxDistance,
      withinToolThreshold: h.distance <= toolMaxDistance,
    }))

    return NextResponse.json(
      ok({
        query: q,
        prefetchEnabled: cfg.kbPrefetchEnabled,
        prefetchTopK: cfg.kbPrefetchTopK,
        prefetchMaxDistance,
        toolMaxDistance,
        hits,
      })
    )
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}
