"use client"

import { useState } from "react"
import { Search, ShieldAlert, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { DataState } from "@/components/admin/data-state"
import { ItemCard } from "@/components/admin/item-card"
import { fetchApi } from "@/lib/core/http-client"

interface SearchHit {
  id: number
  content: string
  source: string | null
  distance: number
  withinPrefetchThreshold: boolean
  withinToolThreshold: boolean
}

interface SearchPayload {
  query: string
  prefetchEnabled: boolean
  prefetchTopK: number
  prefetchMaxDistance: number
  toolMaxDistance: number
  hits: SearchHit[]
}

export function KbSearchSheet({
  open,
  onOpenChange,
  onOpenDoc,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenDoc?: (path: string) => void
}) {
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SearchPayload | null>(null)

  async function runSearch(e?: React.FormEvent) {
    e?.preventDefault()
    const q = query.trim()
    if (!q) return
    setLoading(true)
    setError(null)
    try {
      const r = await fetchApi<SearchPayload>(
        `/api/kb/search?q=${encodeURIComponent(q)}&topK=8`
      )
      if (r.ok) {
        setResult(r.data)
      } else {
        setError(r.error || "检索测试失败")
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>向量检索测试台</SheetTitle>
          <SheetDescription>
            输入真实客户提问，检查知识库近邻分块与 L2
            距离是否能通过自动预检索门限。
          </SheetDescription>
        </SheetHeader>

        <form
          onSubmit={(e) => void runSearch(e)}
          className="flex items-center gap-2 px-4 pt-2"
        >
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="例如：Claude Code 怎么配置中转地址？"
            aria-label="测试检索问题"
          />
          <Button type="submit" size="sm" disabled={loading || !query.trim()}>
            {loading ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Search data-icon="inline-start" />
            )}
            检索
          </Button>
        </form>

        {result && (
          <p className="px-4 text-xs text-muted-foreground tabular-nums">
            自动预检索门限 ≤ {result.prefetchMaxDistance}（Top-
            {result.prefetchTopK}，
            {result.prefetchEnabled ? "已开启" : "已关闭"}
            ）· kb_search 工具门限 ≤ {result.toolMaxDistance}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          <DataState
            loading={loading}
            error={error}
            onRetry={() => void runSearch()}
            empty={!result || result.hits.length === 0}
            emptyIcon={Search}
            emptyTitle={result ? "知识库无命中分块" : "输入问题开始测试"}
            emptyDescription={
              result
                ? "请新建相关文档或执行「重建索引」后再试。"
                : "返回结果将按向量 L2 距离由近到远排序（数值越小越相似）。"
            }
            skeleton={<Skeleton className="h-40 w-full" />}
          >
            <div className="flex flex-col gap-2.5 pb-4">
              {result?.hits.map((h, i) => {
                const isFileDoc =
                  Boolean(h.source) && !h.source!.startsWith("human-reflection")
                return (
                  <ItemCard
                    key={h.id}
                    meta={
                      <div className="flex w-full flex-wrap items-center gap-1.5">
                        <span className="font-mono">#{i + 1}</span>
                        {h.withinPrefetchThreshold ? (
                          <Badge variant="secondary">
                            <ShieldCheck data-icon="inline-start" />
                            预检索命中
                          </Badge>
                        ) : h.withinToolThreshold ? (
                          <Badge variant="outline">仅工具命中</Badge>
                        ) : (
                          <Badge variant="destructive">
                            <ShieldAlert data-icon="inline-start" />
                            超出阈值
                          </Badge>
                        )}
                        <span className="font-mono text-xs tabular-nums">
                          L2 = {h.distance}
                        </span>
                        {h.source && (
                          <span className="ml-auto truncate font-mono text-xs">
                            {isFileDoc && onOpenDoc ? (
                              <button
                                type="button"
                                className="underline hover:text-foreground"
                                onClick={() => {
                                  onOpenDoc(h.source!)
                                  onOpenChange(false)
                                }}
                              >
                                {h.source}
                              </button>
                            ) : (
                              h.source
                            )}
                          </span>
                        )}
                      </div>
                    }
                  >
                    <p className="text-xs whitespace-pre-wrap">{h.content}</p>
                  </ItemCard>
                )
              })}
            </div>
          </DataState>
        </div>
      </SheetContent>
    </Sheet>
  )
}
