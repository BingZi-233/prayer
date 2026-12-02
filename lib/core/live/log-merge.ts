import { LIVE_LOG_LIMIT } from "./topics"

export { LIVE_LOG_LIMIT }

/** 抽出带单调 seq 的条目;非法元素丢弃。 */
export function asSeqEntries<T extends { seq: number }>(value: unknown): T[] {
  if (!Array.isArray(value)) return []
  const out: T[] = []
  for (const item of value) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as { seq: unknown }).seq === "number"
    ) {
      out.push(item as T)
    }
  }
  return out
}

/**
 * 只追加 seq 大于当前列表最大 seq 的条目,按 seq 去重后升序接到末尾。
 * 列表超过 limit 时丢掉最旧的。incoming 全被丢弃且未超限时返回原引用。
 */
export function appendLogEntries<T extends { seq: number }>(
  current: readonly T[],
  incoming: readonly T[],
  limit = LIVE_LOG_LIMIT
): T[] {
  let maxSeq = Number.NEGATIVE_INFINITY
  for (const entry of current) {
    if (entry.seq > maxSeq) maxSeq = entry.seq
  }
  const seen = new Set<number>()
  const extra: T[] = []
  for (const entry of incoming) {
    if (entry.seq <= maxSeq || seen.has(entry.seq)) continue
    seen.add(entry.seq)
    extra.push(entry)
  }
  extra.sort((a, b) => a.seq - b.seq)
  if (extra.length === 0) {
    return current.length > limit
      ? current.slice(current.length - limit)
      : (current as T[])
  }
  const next = current.concat(extra)
  return next.length > limit ? next.slice(next.length - limit) : next
}
