import type { ReflectionStatus } from "../../core/db/models"
import { DEFAULT_KB_CHUNK_MAX_CHARS } from "./kb-chunker"

/**
 * 合并上限。目标文档超过这个段数就不再作为候选:合并会让整份文档重新分块、
 * 重新 embed,大文档(如 legal/terms.md)每次升格都全量重算,代价随文档增长。
 * 与 500 字分块配合,40 段约 2 万字。
 */
export const MAX_MERGE_CHUNKS = 40

/**
 * 单元形状检查:含空行会切出孤立标题块;超长会被 500 字规则硬切在句子中间。
 * 成文与落盘两道闸门共用,落盘侧还覆盖崩溃残局自愈。
 */
export function unitShapeIssue(content: string): string | null {
  if (/\n\s*\n/.test(content)) return "单元含空行"
  if (content.length > DEFAULT_KB_CHUNK_MAX_CHARS)
    return `单元超长(${content.length} > ${DEFAULT_KB_CHUNK_MAX_CHARS})`
  return null
}

/**
 * 升格门禁:成文(promoteEntryUnlocked)与落盘(applyPromoteUnlocked)都要过。
 */
export function assertPromotable<T extends { status: ReflectionStatus }>(
  entry: T | null
): { ok: true; entry: T } | { ok: false; reason: string } {
  if (!entry) return { ok: false, reason: "条目不存在" }
  if (entry.status === "rejected")
    return { ok: false, reason: "已驳回,不可升格" }
  if (entry.status === "pending")
    return { ok: false, reason: "待审条目,请先审核入库" }
  return { ok: true, entry }
}
