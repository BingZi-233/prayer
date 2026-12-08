import { z } from "zod"
import {
  allChannelSecretFields,
  type ChannelSecretField,
} from "../chat/channel-meta"
import { CHANNEL_IDS } from "../chat/types"
import { mergeSecret } from "../settings-writer"
import {
  appConfigBaseSchema,
  groupPolicySchema,
  isSafeGroupPolicyKey,
  isConfigRecord,
  type AppConfig,
  type GroupPolicy,
} from "./schema"

type ConfigShape = typeof appConfigBaseSchema.shape
type PatchShape = {
  [K in keyof ConfigShape]: z.ZodOptional<ReturnType<ConfigShape[K]["unwrap"]>>
}

const chatRefPatchItemSchema = z.object({
  channel: z.enum(CHANNEL_IDS),
  chatId: z.string().trim().min(1),
})

const secretFieldEnum = z.enum([
  "onebotAccessToken",
  "telegramBotToken",
  "qqbotAppSecret",
])

const groupPoliciesPatchSchema = z.preprocess(
  (value) => {
    if (
      isConfigRecord(value) &&
      Object.keys(value).some((key) => !isSafeGroupPolicyKey(key))
    )
      return null
    return value
  },
  z
    .record(z.string(), groupPolicySchema.nullable())
    .superRefine((record, ctx) => {
      for (const key of Object.keys(record)) {
        if (!isSafeGroupPolicyKey(key))
          ctx.addIssue({ code: "custom", message: "群策略键非法" })
      }
    })
    .optional()
)

// 先去掉 default 再 optional：否则 Zod 会给未提交字段补默认值，局部保存会覆盖旧值。
const patchFields = Object.fromEntries(
  Object.entries(appConfigBaseSchema.shape).map(([key, schema]) => [
    key,
    schema.unwrap().optional(),
  ])
) as PatchShape

export const configPatchSchema = z.object(patchFields).extend({
  /** null 删除该群覆盖；对象整份替换该群策略，其他群保持原样。 */
  groupPolicies: groupPoliciesPatchSchema,
  /** 显式清空指定通道密钥(与空串“保持旧值”语义明确区分，使管理页可真正移除已配密钥)。 */
  clearSecrets: z.array(secretFieldEnum).optional(),
  /** 服务端原子增删生效会话，避免管理端 GET+PUT 并发读改写互相覆盖。 */
  enabledChatsPatch: z
    .object({
      add: z.array(chatRefPatchItemSchema).optional(),
      remove: z.array(chatRefPatchItemSchema).optional(),
    })
    .optional(),
})

export type ConfigPatch = z.output<typeof configPatchSchema>

/** HTTP 更新语义的纯函数；不读库、不重启运行时，也不修改传入对象。 */
export function mergeConfigPatch(
  current: AppConfig,
  patch: ConfigPatch
): Partial<AppConfig> {
  const { groupPolicies, clearSecrets, enabledChatsPatch, ...fields } = patch
  const next: Partial<AppConfig> = { ...fields }

  const cleared = new Set<ChannelSecretField>(clearSecrets ?? [])
  for (const key of allChannelSecretFields()) {
    if (cleared.has(key)) {
      next[key] = ""
    } else if (fields[key] !== undefined) {
      next[key] = mergeSecret(current[key], fields[key] ?? "")
    }
  }

  if (enabledChatsPatch !== undefined) {
    const base = [...(next.enabledChats ?? current.enabledChats)]
    const removeKeys = new Set(
      (enabledChatsPatch.remove ?? []).map((c) => `${c.channel}:${c.chatId}`)
    )
    const kept = base.filter((c) => !removeKeys.has(`${c.channel}:${c.chatId}`))
    const existingKeys = new Set(kept.map((c) => `${c.channel}:${c.chatId}`))
    for (const item of enabledChatsPatch.add ?? []) {
      const k = `${item.channel}:${item.chatId}`
      if (!existingKeys.has(k)) {
        kept.push(item)
        existingKeys.add(k)
      }
    }
    next.enabledChats = kept
  }

  if (groupPolicies !== undefined) {
    const merged: Record<string, GroupPolicy> = Object.fromEntries(
      Object.entries(current.groupPolicies).filter(([key]) =>
        isSafeGroupPolicyKey(key)
      )
    )
    for (const [key, policy] of Object.entries(groupPolicies)) {
      if (!isSafeGroupPolicyKey(key)) continue
      const clean =
        policy === null
          ? {}
          : Object.fromEntries(
              Object.entries(policy).filter(([, value]) => value !== undefined)
            )
      if (Object.keys(clean).length === 0) delete merged[key]
      else merged[key] = clean
    }
    next.groupPolicies = merged
  }
  return next
}
