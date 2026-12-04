/**
 * QQ 官方机器人消息格式适配。
 *
 * 群聊/C2C 自定义 Markdown(msg_type 2)已对所有机器人开放,但官方语法不含
 * 表格与代码块:toQqMarkdown 只把这两样降级,其余(标题/加粗/列表/链接/引用)
 * 原样交给 QQ 渲染。markdownToPlain 是 Markdown 发送失败时的纯文本兜底。
 */

const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const FENCE_RE = /^\s*(```|~~~)/
const LIST_RE = /^\s*([-*+]|\d+\.)\s+/

function isTableRow(line: string): boolean {
  const t = line.trim()
  return t.startsWith("|") && t.endsWith("|") && t.length > 1
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim())
}

function isTableSep(line: string): boolean {
  return TABLE_SEP_RE.test(line) && line.includes("-")
}

function inline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, "$1 $2")
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, "$1 $2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
}

/** 表格转列表:首行作表头,数据行写成「- **首列**:列2 / 列3」 */
function tableToList(rows: string[][]): string[] {
  if (rows.length === 0) return []
  const [head, ...body] = rows
  if (body.length === 0) return [`- ${head!.join(" / ")}`]
  const rest = head!.slice(1)
  return body.map((cells) => {
    const tail = cells
      .slice(1)
      .map((c, i) => (rest[i] ? `${rest[i]} ${c}` : c))
      .join(",")
    return tail ? `- **${cells[0]}**:${tail}` : `- **${cells[0]}**`
  })
}

/** 转成 QQ 支持的 Markdown 子集。 */
export function toQqMarkdown(md: string): string {
  const out: string[] = []
  let inFence = false
  let table: string[][] = []
  const flushTable = () => {
    if (table.length === 0) return
    if (out.length && out[out.length - 1]!.trim() !== "") out.push("")
    out.push(...tableToList(table))
    table = []
  }
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    if (FENCE_RE.test(raw)) {
      flushTable()
      inFence = !inFence
      continue
    }
    if (inFence) {
      // 代码块不受支持:逐行原样输出,用 ​ 防止被当成 Markdown 语法
      out.push(raw.trim() ? `​${raw}` : raw)
      continue
    }
    if (isTableRow(raw)) {
      if (!isTableSep(raw)) table.push(tableCells(raw))
      continue
    }
    flushTable()
    const line = raw.replace(/^(\s{0,3})#{3,6}\s+/, "$1## ")
    // 官方:列表紧跟正文需空一行才会被识别
    if (LIST_RE.test(line)) {
      const prev = out[out.length - 1]
      if (prev !== undefined && prev.trim() !== "" && !LIST_RE.test(prev)) {
        out.push("")
      }
    }
    out.push(line)
  }
  flushTable()
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** 纯文本兜底:去掉全部 Markdown 符号。 */
export function markdownToPlain(md: string): string {
  const out: string[] = []
  let inFence = false
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    if (FENCE_RE.test(raw)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      out.push(raw)
      continue
    }
    if (isTableSep(raw)) continue
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) continue
    if (isTableRow(raw)) {
      out.push(tableCells(raw).map(inline).join(" / "))
      continue
    }
    const line = raw
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^\s{0,3}>\s?/, "")
      .replace(/^(\s*)[*+]\s+/, "$1- ")
    out.push(inline(line))
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}
