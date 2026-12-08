import { useEffect, useState } from "react"
import { toast } from "sonner"
import { fetchApi } from "@/lib/core/http-client"
import { encPath } from "./tree"
import type { IngestResult } from "./types"
import { useKbTree } from "./use-kb-tree"
import { useKbEditor } from "./use-kb-editor"

/**
 * 知识库工作台聚合 Hook:
 * 组合目录树(useKbTree)、防竞态编辑器(useKbEditor)与文件系统/向量索引变更动作。
 */
export function useKbFiles() {
  const treeState = useKbTree()
  const editor = useKbEditor()

  const [ingesting, setIngesting] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createPath, setCreatePath] = useState("")
  const [renameOpen, setRenameOpen] = useState(false)
  const [renamePath, setRenamePath] = useState("")
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [busyFs, setBusyFs] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const {
    active,
    unsaved,
    saving,
    saveOnly,
    openFile,
    loadChunks,
    setDirtyDocs,
    resetActiveFile,
    setPendingNav,
  } = editor
  const { loadFiles, loadStats, expandAncestors } = treeState

  // ⌘/Ctrl+S 保存
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault()
        if (active && unsaved && !saving && !ingesting) void saveOnly()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [active, unsaved, saving, ingesting, saveOnly])

  async function ingest(): Promise<boolean> {
    setIngesting(true)
    try {
      const r = await fetchApi<IngestResult[]>("/api/kb/ingest", {
        method: "POST",
        timeoutMs: 120_000,
      })
      if (r.ok) {
        const results = r.data ?? []
        if (results.length === 0) toast.success("索引重建完成：无文件")
        else {
          const totalChunks = results.reduce((sum, x) => sum + x.chunks, 0)
          toast.success(
            `索引重建完成：${results.length} 个文档，共 ${totalChunks} 个分块`
          )
        }
        setDirtyDocs(new Set())
        void loadStats()
        if (active) void loadChunks(active)
        return true
      }
      toast.error(`重建失败：${r.error}`)
      return false
    } finally {
      setIngesting(false)
    }
  }

  async function saveAndIngest() {
    // 若当前无未保存修改(已提前保存过)，直接执行重建索引，避免冗余空写与重复 toast
    if (unsaved) {
      const okSave = await saveOnly()
      if (!okSave) return
    }
    await ingest()
  }

  async function createFile(initialTitle?: string) {
    const path = createPath.trim().replace(/^\/+/, "")
    if (!path) {
      toast.error("请输入路径")
      return
    }
    const heading =
      initialTitle?.trim() ||
      path
        .split("/")
        .pop()
        ?.replace(/\.(md|txt)$/, "") ||
      "新文档"
    setBusyFs(true)
    try {
      const r = await fetchApi<{ path: string }>("/api/kb", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path,
          content: `# ${heading}\n\n`,
        }),
      })
      if (r.ok) {
        toast.success(`已创建 ${r.data.path}`)
        setCreateOpen(false)
        setCreatePath("")
        await loadFiles()
        expandAncestors(r.data.path)
        if (unsaved) setPendingNav({ type: "open", path: r.data.path })
        else void openFile(r.data.path)
      } else toast.error(r.error || "创建失败")
    } finally {
      setBusyFs(false)
    }
  }

  async function renameFile() {
    if (!active) return
    const newPath = renamePath.trim().replace(/^\/+/, "")
    if (!newPath) {
      toast.error("请输入新路径")
      return
    }
    if (unsaved) {
      toast.message("请先保存或丢弃未保存改动")
      return
    }
    setBusyFs(true)
    try {
      const r = await fetchApi<{ path: string }>(`/api/kb/${encPath(active)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ newPath }),
      })
      if (r.ok) {
        const next = r.data.path
        toast.success(`已重命名为 ${next}`)
        setRenameOpen(false)
        setDirtyDocs((prev) => {
          const n = new Set(prev)
          if (n.delete(active)) n.add(next)
          return n
        })
        await loadFiles()
        void loadStats()
        void openFile(next)
      } else toast.error(r.error || "重命名失败")
    } finally {
      setBusyFs(false)
    }
  }

  async function deleteFile() {
    if (!active) return
    setBusyFs(true)
    try {
      const r = await fetchApi<{ purged?: number }>(
        `/api/kb/${encPath(active)}`,
        {
          method: "DELETE",
        }
      )
      if (r.ok) {
        toast.success(
          `已删除 ${active}${r.data.purged ? `（清 ${r.data.purged} 分块）` : ""}`
        )
        setDeleteOpen(false)
        setDirtyDocs((prev) => {
          const n = new Set(prev)
          n.delete(active)
          return n
        })
        resetActiveFile()
        await loadFiles()
        void loadStats()
      } else toast.error(r.error || "删除失败")
    } finally {
      setBusyFs(false)
    }
  }

  return {
    ...treeState,
    ...editor,
    ingesting,
    createOpen,
    setCreateOpen,
    createPath,
    setCreatePath,
    renameOpen,
    setRenameOpen,
    renamePath,
    setRenamePath,
    deleteOpen,
    setDeleteOpen,
    busyFs,
    searchOpen,
    setSearchOpen,
    ingest,
    saveAndIngest,
    createFile,
    renameFile,
    deleteFile,
  }
}
