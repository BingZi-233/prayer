import { useCallback, useEffect, useMemo, useState } from "react"
import { subscribeLive } from "@/components/admin/live-socket"
import { fetchApi } from "@/lib/core/http-client"
import { buildTree } from "./tree"
import type { KbStats } from "./types"

/**
 * 知识库目录树与向量统计状态:
 * 独立管理文件列表、索引统计、错误重试、搜索与目录展开，并监听 `kb` 实时主题(如反思自动升格成文后自动刷新)。
 */
export function useKbTree() {
  const [files, setFiles] = useState<string[] | null>(null)
  const [filesError, setFilesError] = useState<string | null>(null)
  const [stats, setStats] = useState<KbStats | null>(null)
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const loadFiles = useCallback(async () => {
    const r = await fetchApi<string[]>("/api/kb")
    if (r.ok) {
      setFiles(r.data)
      setFilesError(null)
    } else {
      setFilesError(r.error || "加载文件列表失败")
    }
  }, [])

  const loadStats = useCallback(async () => {
    const r = await fetchApi<KbStats>("/api/kb/vec")
    if (r.ok) setStats(r.data)
  }, [])

  const reloadTree = useCallback(async () => {
    await Promise.all([loadFiles(), loadStats()])
  }, [loadFiles, loadStats])

  useEffect(() => {
    void (async () => {
      await reloadTree()
    })()
    return subscribeLive(["reflection"], () => {
      if (!document.hidden) void reloadTree()
    })
  }, [reloadTree])

  const [prevFiles, setPrevFiles] = useState(files)
  if (files !== prevFiles) {
    setPrevFiles(files)
    if (files?.length) {
      setExpanded((prev) => {
        if (prev.size > 0) return prev
        const next = new Set<string>()
        for (const f of files) {
          const i = f.indexOf("/")
          if (i > 0) next.add(f.slice(0, i))
        }
        return next
      })
    }
  }

  const chunksOf = useCallback(
    (f: string) => stats?.docs.find((d) => d.doc === f)?.chunks ?? 0,
    [stats]
  )

  const filteredFiles = useMemo(() => {
    if (!files) return []
    const q = query.trim().toLowerCase()
    if (!q) return files
    return files.filter((f) => f.toLowerCase().includes(q))
  }, [files, query])

  const tree = useMemo(() => buildTree(filteredFiles), [filteredFiles])

  const [prevSearch, setPrevSearch] = useState({ query, filteredFiles })
  if (
    prevSearch.query !== query ||
    prevSearch.filteredFiles !== filteredFiles
  ) {
    setPrevSearch({ query, filteredFiles })
    if (query.trim()) {
      setExpanded((prev) => {
        const next = new Set(prev)
        for (const f of filteredFiles) {
          const parts = f.split("/")
          for (let i = 1; i < parts.length; i++)
            next.add(parts.slice(0, i).join("/"))
        }
        return next
      })
    }
  }

  const expandAncestors = useCallback((filePath: string) => {
    const parts = filePath.split("/")
    setExpanded((prev) => {
      const next = new Set(prev)
      for (let i = 1; i < parts.length; i++)
        next.add(parts.slice(0, i).join("/"))
      return next
    })
  }, [])

  const toggleDir = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  const orphan = stats ? stats.chunks - stats.vecs : 0

  return {
    files,
    filesError,
    stats,
    orphan,
    query,
    setQuery,
    expanded,
    filteredFiles,
    tree,
    chunksOf,
    loadFiles,
    loadStats,
    reloadTree,
    expandAncestors,
    toggleDir,
  }
}
