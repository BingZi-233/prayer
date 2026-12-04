/**
 * QQ 官方机器人 msg_type 0 是纯文本,Markdown 符号会原样显示。
 * 这里把模型常写的 Markdown 降成可读纯文本:去标题/加粗/行内代码/围栏,
 * 表格转成「列1 / 列2」逐行,链接留文字与地址。
 */

const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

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

export function markdownToPlain(md: string): string {
  const out: string[] = []
  let inFence = false
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      out.push(raw)
      continue
    }
    if (TABLE_SEP_RE.test(raw) && raw.includes("-")) continue
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) continue
    let line = raw
    if (isTableRow(line)) {
      line = tableCells(line).map(inline).join(" / ")
      out.push(line)
      continue
    }
    line = line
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
