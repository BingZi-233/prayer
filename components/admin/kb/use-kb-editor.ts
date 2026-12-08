import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { fetchApi } from "@/lib/core/http-client"
import { encPath } from "./tree"
import type { KbChunk, PendingNav } from "./types"

/**
 * 知识库单文档编辑器状态机:
 * 使用请求代际计数(generation)与 AbortController 防止快速连续点击多个文档时
 * 慢返回的旧请求覆盖当前选中文档正文(根治串档覆盖写坏文件竞态)。
 */
export function useKbEditor() {
  const [active, setActive] = useState<string | null>(null)
  const [content, setContent] = useState("")
  const [savedContent, setSavedContent] = useState("")
  const [saving, setSaving] = useState(false)
  const [chunks, setChunks] = useState<KbChunk[]>([])
  const [loadingChunks, setLoadingChunks] = useState(false)
  const [loadingFile, setLoadingFile] = useState(false)
  const [dirtyDocs, setDirtyDocs] = useState<Set<string>>(new Set())
  const [tab, setTab] = useState<"edit" | "preview" | "chunks">("edit")
  const [pendingNav, setPendingNav] = useState<PendingNav | null>(null)

  const openGenRef = useRef(0)
  const chunkGenRef = useRef(0)
  const fileAbortRef = useRef<AbortController | null>(null)
  const chunkAbortRef = useRef<AbortController | null>(null)

  const unsaved = active != null && content !== savedContent
  const dirty = active ? dirtyDocs.has(active) || unsaved : false

  const resetActiveFile = useCallback(() => {
    fileAbortRef.current?.abort()
    chunkAbortRef.current?.abort()
    openGenRef.current++
    chunkGenRef.current++
    setActive(null)
    setContent("")
    setSavedContent("")
    setChunks([])
    setLoadingFile(false)
    setLoadingChunks(false)
  }, [])

  useEffect(() => {
    return () => {
      fileAbortRef.current?.abort()
      chunkAbortRef.current?.abort()
    }
  }, [])

  const loadChunks = useCallback(async (f: string) => {
    chunkAbortRef.current?.abort()
    const ctrl = new AbortController()
    chunkAbortRef.current = ctrl
    const gen = ++chunkGenRef.current
    setLoadingChunks(true)
    try {
      const r = await fetchApi<KbChunk[]>(
        `/api/kb/vec?doc=${encodeURIComponent(f)}`,
        { signal: ctrl.signal }
      )
      if (chunkGenRef.current !== gen || ctrl.signal.aborted) return
      setChunks(r.ok ? r.data : [])
    } finally {
      if (chunkGenRef.current === gen) {
        setLoadingChunks(false)
      }
    }
  }, [])

  const openFile = useCallback(
    async (f: string) => {
      fileAbortRef.current?.abort()
      const ctrl = new AbortController()
      fileAbortRef.current = ctrl
      const gen = ++openGenRef.current

      setLoadingFile(true)
      setActive(f)
      setChunks([])
      setTab("edit")
      try {
        const r = await fetchApi<string>(`/api/kb/${encPath(f)}`, {
          signal: ctrl.signal,
        })
        if (openGenRef.current !== gen || ctrl.signal.aborted) return
        if (r.ok) {
          setContent(r.data)
          setSavedContent(r.data)
        } else {
          toast.error(r.error || "打开失败")
        }
        void loadChunks(f)
      } finally {
        if (openGenRef.current === gen) {
          setLoadingFile(false)
        }
      }
    },
    [loadChunks]
  )

  const requestOpen = useCallback(
    (f: string) => {
      if (f === active) return
      if (unsaved) {
        setPendingNav({ type: "open", path: f })
        return
      }
      void openFile(f)
    },
    [active, openFile, unsaved]
  )

  const closeFile = useCallback(() => {
    if (unsaved) {
      setPendingNav({ type: "clear" })
      return
    }
    resetActiveFile()
  }, [resetActiveFile, unsaved])

  const confirmDiscard = useCallback(() => {
    const p = pendingNav
    setPendingNav(null)
    if (!p) return
    if (p.type === "open") void openFile(p.path)
    else resetActiveFile()
  }, [openFile, pendingNav, resetActiveFile])

  const saveOnly = useCallback(async (): Promise<boolean> => {
    if (!active) return false
    setSaving(true)
    try {
      const r = await fetchApi(`/api/kb/${encPath(active)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content }),
      })
      if (r.ok) {
        setSavedContent(content)
        setDirtyDocs((prev) => new Set(prev).add(active))
        toast.success(`已保存 ${active}（尚未重建索引）`)
        return true
      }
      toast.error(`保存失败:${r.error}`)
      return false
    } finally {
      setSaving(false)
    }
  }, [active, content])

  useEffect(() => {
    if (!unsaved) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [unsaved])

  return {
    active,
    content,
    setContent,
    savedContent,
    saving,
    chunks,
    loadingChunks,
    loadingFile,
    dirtyDocs,
    setDirtyDocs,
    tab,
    setTab,
    pendingNav,
    setPendingNav,
    unsaved,
    dirty,
    resetActiveFile,
    loadChunks,
    openFile,
    requestOpen,
    closeFile,
    confirmDiscard,
    saveOnly,
  }
}
