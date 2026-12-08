/**
 * 知识检索的向量近邻 SQL(唯一事实源)。
 * 过滤 reflection_meta.status:pending(反思默认待审,审核前不得进检索)、
 * rejected(人工纠错须立刻从检索消失)。升格即物理删除 chunk,不再有 promoted 状态。
 * 无 meta 的条目视为 approved。
 * 消费者:KnowledgeRepository.searchKb 与 cs 插件子进程的内联语句——此前
 * 插件侧内联副本漏了过滤,管理员驳回的错误知识仍会经 kb_search 工具漏给用户。
 * includePending=true 仅供反思自身(入库去重、反思上下文)看见待审条目,不得用于对用户的检索。
 *
 * 本文件不得引入任何 import:cs 子进程以 Node strip-only 模式按路径直接加载它。
 */
export function kbSearchSql(opts: { includePending: boolean }): string {
  const excluded = opts.includePending ? "'rejected'" : "'pending', 'rejected'"
  return `SELECT c.id, c.content, c.source, v.distance
     FROM kb_vec v
     JOIN kb_chunks c ON c.id = v.chunk_id
     LEFT JOIN reflection_meta m ON m.chunk_id = c.id
     WHERE v.embedding MATCH ? AND k = ?
       AND COALESCE(m.status, 'approved') NOT IN (${excluded})
     ORDER BY v.distance`
}

export const KB_SEARCH_SQL = kbSearchSql({ includePending: false })

/**
 * vec0 虚拟表的 `k = ?` 先在全量向量里截取前 k 条，随后 SQLite 才执行
 * `LEFT JOIN reflection_meta` 过滤 pending/rejected。若高频问题积压多条待审或
 * 已驳回反思，直接传目标 k 会把正式知识库条目挤出候选集导致 0 命中。
 * 因此逐步放大 KNN 候选池直至凑够 k 条有效记录或触达上限(2000)。
 */
export function searchKbWithOverfetch<T>(
  runQuery: (embeddingBuf: Buffer, candidateK: number) => T[],
  query: Float32Array,
  k: number
): T[] {
  if (!Number.isFinite(k) || k <= 0) return []
  const target = Math.floor(k)
  const buf = Buffer.from(query.buffer, query.byteOffset, query.byteLength)
  const steps = [Math.max(target * 4, 20), Math.max(target * 16, 80), 2000]
  for (const cand of steps) {
    const rows = runQuery(buf, cand)
    if (rows.length >= target || cand >= 2000) return rows.slice(0, target)
  }
  return []
}

/**
 * 知识片段送入模型前的敏感词脱敏(零依赖纯函数，供 cs-mcp strip-only 子进程安全复用)。
 * 避免命中含历史群聊缩写的片段导致 MiniMax 500 input new_sensitive 整轮报错。
 */
const KB_SNIPPET_REPLACEMENTS: readonly [RegExp, string][] = [
  [/科学\s*上网/gi, "[网络]"],
  [/科學\s*上網/gi, "[网络]"],
  [/翻\s*墙/gi, "[网络]"],
  [/翻\s*牆/gi, "[网络]"],
  [/(?<![a-zA-Z0-9])fq(?![a-zA-Z0-9])/gi, "[网络]"],
  [/sk-ant-[A-Za-z0-9_-]{8,}/g, "[TOKEN]"],
  [/\bsk-[A-Za-z0-9]{16,}/g, "[TOKEN]"],
]

export function sanitizeKbSnippet(text: string): string {
  if (!text) return text
  let out = text
  for (const [re, rep] of KB_SNIPPET_REPLACEMENTS) {
    out = out.replace(re, rep)
  }
  return out
}
