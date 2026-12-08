"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { useLive } from "@/components/live-provider"
import type { AppConfig as Cfg } from "@/lib/core/config/schema"
import type { ChannelId, ChatRef } from "@/lib/core/chat/types"
import {
  allChannelSecretFields,
  type ChannelSecretField,
} from "@/lib/core/chat/channel-meta"
import { fetchApi } from "@/lib/core/http-client"
import { useConfigLookups } from "./use-config-lookups"
import {
  qqChatIds,
  tgChatIds,
  qqbotGroupOpenids,
  withQqChats,
  withTgChats,
  withQqBotGroups,
  withoutAdminChat,
  adminQqId,
  mergeTgChats,
  mergeQqBotGroups,
  parseQqBotGroupOpenid,
} from "./form-values"

type ScalarConfigKey = Exclude<
  {
    [K in keyof Cfg]: NonNullable<Cfg[K]> extends string | number ? K : never
  }[keyof Cfg],
  undefined
>

export type UnitMsKey =
  | "proactiveSilenceMs"
  | "proactiveScanMs"
  | "reflectScanMs"
  | "reflectLookbackMs"
  | "reflectSettleMs"
  | "reflectPromoteMs"
  | "resumeTtlMs"
  | "sdkTimeoutMs"

/** 配置页的取数和保存边界；区块组件只编辑同一份草稿。 */
export function useConfigForm() {
  const { status } = useLive()
  const [cfg, setCfg] = useState<Cfg | null>(null)
  /** 上次保存(或加载)时的配置快照,用来判断有没有未保存改动及支持一键还原 */
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** 待加入的 TG chat id 草稿（点添加 / 保存时合并） */
  const [tgChatDraft, setTgChatDraft] = useState("")
  /** 待加入的 QQ 官方机器人群 openid 草稿 */
  const [qqbotChatDraft, setQqbotChatDraft] = useState("")
  /** 数值输入框的原始字符串草稿：允许输入小数点、退格清空而不立刻强转为 0 或 NaN */
  const [rawDrafts, setRawDrafts] = useState<Record<string, string>>({})
  /** 显式要求清空的已存渠道密钥字段 */
  const [clearedSecrets, setClearedSecrets] = useState<Set<ChannelSecretField>>(
    new Set()
  )

  const [error, setError] = useState<string | null>(null)
  const [loadVersion, setLoadVersion] = useState(0)
  const reload = () => setLoadVersion((version) => version + 1)

  useEffect(() => {
    const controller = new AbortController()
    fetchApi<Cfg>("/api/config", { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        if (!result.ok) {
          setError(result.error || "配置加载失败")
          return
        }
        setCfg(result.data)
        setSavedSnapshot(JSON.stringify(result.data))
        setRawDrafts({})
        setClearedSecrets(new Set())
        setError(null)
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "配置加载失败")
        }
      })
    return () => controller.abort()
  }, [loadVersion])

  const { groups, groupsLoading, admins, adminsLoading, chatNames } =
    useConfigLookups(cfg)

  function updateField(k: ScalarConfigKey, v: string) {
    if (!cfg) return
    if (typeof cfg[k] === "number") {
      setRawDrafts((prev) => ({ ...prev, [k]: v }))
      const trimmed = v.trim()
      if (trimmed !== "") {
        const parsed = Number(trimmed)
        if (Number.isFinite(parsed)) {
          setCfg({ ...cfg, [k]: parsed })
        }
      }
      return
    }
    setCfg({ ...cfg, [k]: v })
  }

  function unitValue(k: UnitMsKey, formatted: string): string {
    return Object.prototype.hasOwnProperty.call(rawDrafts, k)
      ? rawDrafts[k]
      : formatted
  }

  function updateUnitMs(k: UnitMsKey, raw: string, unitMs: number) {
    if (!cfg) return
    setRawDrafts((prev) => ({ ...prev, [k]: raw }))
    const trimmed = raw.trim()
    if (trimmed !== "") {
      const parsed = Number(trimmed)
      if (Number.isFinite(parsed) && parsed >= 0) {
        setCfg({ ...cfg, [k]: Math.round(parsed * unitMs) })
      }
    }
  }

  function updateSecret(field: ChannelSecretField, value: string) {
    if (!cfg) return
    if (value.trim() !== "") {
      setClearedSecrets((prev) => {
        if (!prev.has(field)) return prev
        const next = new Set(prev)
        next.delete(field)
        return next
      })
    }
    setCfg({ ...cfg, [field]: value })
  }

  function clearSecret(field: ChannelSecretField) {
    if (!cfg) return
    setClearedSecrets((prev) => {
      const next = new Set(prev)
      next.add(field)
      return next
    })
    setCfg({ ...cfg, [field]: "" })
  }

  function undoClearSecret(field: ChannelSecretField) {
    if (!cfg || !savedSnapshot) return
    const saved = JSON.parse(savedSnapshot) as Cfg
    setClearedSecrets((prev) => {
      if (!prev.has(field)) return prev
      const next = new Set(prev)
      next.delete(field)
      return next
    })
    setCfg({ ...cfg, [field]: saved[field] })
  }

  function isSecretCleared(field: ChannelSecretField): boolean {
    return clearedSecrets.has(field)
  }

  function hasSavedSecret(field: ChannelSecretField): boolean {
    if (!savedSnapshot) return false
    const saved = JSON.parse(savedSnapshot) as Cfg
    const v = saved[field]
    return typeof v === "string" && v.trim().length > 0
  }

  function resetDraft() {
    if (!savedSnapshot) return
    setCfg(JSON.parse(savedSnapshot) as Cfg)
    setTgChatDraft("")
    setQqbotChatDraft("")
    setRawDrafts({})
    setClearedSecrets(new Set())
    toast.message("已还原未保存的更改")
  }

  async function save(silentSuccess = false): Promise<boolean> {
    if (!cfg) return false
    // 校验数值草稿完整性（防止残缺输入如空串、单小数点、非数字静默按旧值落盘）
    for (const [, raw] of Object.entries(rawDrafts)) {
      const trimmed = raw.trim()
      if (trimmed === "" || !Number.isFinite(Number(trimmed))) {
        toast.error("存在未填写完整的数字配置项，请检查后再保存")
        return false
      }
    }
    // 管理面校验：已选通道则 chatId 必填
    if (cfg.adminSurface && !cfg.adminSurface.chatId.trim()) {
      toast.error("管理面已选通道但未填会话")
      return false
    }
    // TG 管理面但 token 真正为空（非掩码）时仅警告，仍允许保存
    if (
      cfg.adminSurface?.channel === "tg" &&
      !(cfg.telegramBotToken ?? "").includes("•") &&
      !(cfg.telegramBotToken ?? "").trim()
    ) {
      toast.message("管理面为 TG 但未配置 Bot Token，通知可能发送失败")
    }
    setBusy(true)
    // 保存前把输入框未点「添加」的内容一并写入
    const tgIds = mergeTgChats(tgChatIds(cfg.enabledChats), tgChatDraft)
    const qqbotIds = mergeQqBotGroups(
      qqbotGroupOpenids(cfg.enabledChats),
      qqbotChatDraft
    )
    const enabledChats = withQqBotGroups(
      withTgChats(cfg.enabledChats, tgIds),
      qqbotIds
    )
    const payload: Partial<Cfg> & { clearSecrets?: ChannelSecretField[] } = {
      ...cfg,
      enabledChats,
      // chatId 去空白，避免 isAdminSurface 精确匹配失败
      adminSurface: cfg.adminSurface
        ? {
            channel: cfg.adminSurface.channel,
            chatId: cfg.adminSurface.chatId.trim(),
          }
        : null,
    }
    for (const field of allChannelSecretFields()) {
      const value = payload[field]
      if (typeof value === "string" && value.includes("•")) {
        delete payload[field]
      }
    }
    if (clearedSecrets.size > 0) {
      payload.clearSecrets = Array.from(clearedSecrets)
    }
    try {
      const r = await fetchApi<Cfg>("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (r.ok) {
        const data = r.data
        const saved = Array.isArray(data.enabledChats)
          ? data.enabledChats
          : enabledChats
        const savedTg = tgChatIds(saved)
        setCfg(data)
        setSavedSnapshot(JSON.stringify(data))
        setTgChatDraft("")
        setQqbotChatDraft("")
        setRawDrafts({})
        setClearedSecrets(new Set())
        if (!silentSuccess) {
          if (savedTg.length === 0 && !data.telegramBotToken) {
            toast.success("配置已保存并生效")
          } else if (savedTg.length === 0) {
            toast.success("配置已保存（TG 生效 Chat 仍为空，@bot 不会应答）")
          } else {
            toast.success(`配置已保存并生效（TG ${savedTg.length} 个 chat）`)
          }
        }
        return true
      } else {
        toast.error(`保存失败:${r.error}`)
        return false
      }
    } catch (e) {
      toast.error(`保存失败:${e instanceof Error ? e.message : String(e)}`)
      return false
    } finally {
      setBusy(false)
    }
  }

  function addTgChat() {
    if (!cfg) return
    const id = tgChatDraft.trim()
    if (!id) return
    // 管理面同一 chat 不能当生效会话
    if (
      cfg.adminSurface?.channel === "tg" &&
      cfg.adminSurface.chatId.trim() === id
    ) {
      toast.message("管理面会话不能设为生效会话", {
        description: "该会话只处理 !reset / !resume 管理命令。",
      })
      setTgChatDraft("")
      return
    }
    // 禁止 Number 化：超级群 id 常为负大整数，字符串原样保留
    const next = mergeTgChats(tgChatIds(cfg.enabledChats), id)
    setCfg({ ...cfg, enabledChats: withTgChats(cfg.enabledChats, next) })
    setTgChatDraft("")
  }

  function removeTgChat(id: string) {
    if (!cfg) return
    const next = tgChatIds(cfg.enabledChats).filter((c) => c !== id)
    setCfg({ ...cfg, enabledChats: withTgChats(cfg.enabledChats, next) })
  }

  function addQqBotGroup() {
    if (!cfg) return
    const id = parseQqBotGroupOpenid(qqbotChatDraft)
    if (!id) return
    if (
      cfg.adminSurface?.channel === "qqbot" &&
      cfg.adminSurface.chatId.trim() === `g:${id}`
    ) {
      toast.message("管理面会话不能设为生效会话", {
        description: "该会话只处理 !reset / !resume 管理命令。",
      })
      setQqbotChatDraft("")
      return
    }
    const next = mergeQqBotGroups(qqbotGroupOpenids(cfg.enabledChats), id)
    setCfg({
      ...cfg,
      enabledChats: withQqBotGroups(cfg.enabledChats, next),
    })
    setQqbotChatDraft("")
  }

  function removeQqBotGroup(id: string) {
    if (!cfg) return
    const next = qqbotGroupOpenids(cfg.enabledChats).filter((c) => c !== id)
    setCfg({
      ...cfg,
      enabledChats: withQqBotGroups(cfg.enabledChats, next),
    })
  }

  const fieldValue = (k: ScalarConfigKey) =>
    Object.prototype.hasOwnProperty.call(rawDrafts, k)
      ? rawDrafts[k]
      : cfg
        ? String(cfg[k] ?? "")
        : ""

  function toggleGroup(id: number) {
    if (!cfg) return
    // 管理群只负责管理命令,不能同时当生效会话
    if (adminQqId(cfg.adminSurface) === id) {
      toast.message("管理群不能设为生效群", {
        description: "该群只处理 !reset / !resume 管理命令,不参与客服问答。",
      })
      return
    }
    const set = new Set(qqChatIds(cfg.enabledChats))
    if (set.has(id)) set.delete(id)
    else set.add(id)
    setCfg({
      ...cfg,
      enabledChats: withQqChats(cfg.enabledChats, Array.from(set)),
    })
  }

  /** 管理面通道：none → null；否则 { channel, chatId }（chatId 可暂空） */
  function setAdminChannel(channel: "none" | ChannelId) {
    if (!cfg) return
    if (channel === "none") {
      setCfg({ ...cfg, adminSurface: null })
      return
    }
    const prev = cfg.adminSurface
    const next: ChatRef = {
      channel,
      chatId: prev?.channel === channel ? prev.chatId : "",
    }
    setCfg({
      ...cfg,
      adminSurface: next,
      enabledChats: withoutAdminChat(cfg.enabledChats, next),
    })
  }

  function setAdminChatId(chatId: string) {
    if (!cfg || !cfg.adminSurface) return
    const next: ChatRef = { ...cfg.adminSurface, chatId }
    setCfg({
      ...cfg,
      adminSurface: next,
      enabledChats: withoutAdminChat(cfg.enabledChats, next),
    })
  }

  function toggleExtraAt(qq: number) {
    if (!cfg) return
    const set = new Set(cfg.extraAtQQs)
    if (set.has(qq)) set.delete(qq)
    else set.add(qq)
    setCfg({ ...cfg, extraAtQQs: Array.from(set) })
  }

  const groupName = (id: number) =>
    groups?.find((g) => g.groupId === id)?.groupName ?? String(id)
  const adminLabel = (qq: number) => {
    const a = admins?.find((x) => x.userId === qq)
    if (a) return `${a.name} (${qq})`
    return String(qq)
  }
  const adminQq = adminQqId(cfg?.adminSurface)
  const adminGroupOptions = (): { groupId: number; groupName: string }[] => {
    if (!groups) return []
    if (adminQq && !groups.some((g) => g.groupId === adminQq)) {
      return [{ groupId: adminQq, groupName: String(adminQq) }, ...groups]
    }
    return groups
  }
  /** TG 管理面：生效列表 + 当前 chatId 不在列表时注入占位 */
  const adminTgOptions = (): string[] => {
    const ids = cfg ? tgChatIds(cfg.enabledChats) : []
    const cur =
      cfg?.adminSurface?.channel === "tg" ? cfg.adminSurface.chatId.trim() : ""
    if (cur && !ids.includes(cur)) return [cur, ...ids]
    return ids
  }
  const enabledQqIds = cfg ? qqChatIds(cfg.enabledChats) : []
  const enabledTgIds = cfg ? tgChatIds(cfg.enabledChats) : []
  const enabledQqBotIds = cfg ? qqbotGroupOpenids(cfg.enabledChats) : []

  const tgChannel = useMemo(
    () => status?.channels?.find((c) => c.id === "tg"),
    [status?.channels]
  )
  const qqbotChannel = useMemo(
    () => status?.channels?.find((c) => c.id === "qqbot"),
    [status?.channels]
  )
  const qqbotConfigured =
    !!cfg &&
    !clearedSecrets.has("qqbotAppSecret") &&
    ((cfg.qqbotAppSecret ?? "").includes("•") ||
      (!!(cfg.qqbotAppId ?? "").trim() && !!(cfg.qqbotAppSecret ?? "").trim()))
  const tgTokenConfigured =
    !!cfg &&
    !clearedSecrets.has("telegramBotToken") &&
    ((cfg.telegramBotToken ?? "").includes("•") ||
      !!(cfg.telegramBotToken ?? "").trim())
  const tgBypassWarn = !!(
    tgChannel?.detail && /bypass-off|privacy/i.test(tgChannel.detail)
  )
  const tgChatTitle = (id: string) => {
    const n = chatNames[`tg:${id}`]
    if (n && n !== id && n !== String(Number(id))) return n
    return null
  }

  const hasRawDraftDiff = useMemo(() => {
    if (!cfg) return false
    for (const [k, raw] of Object.entries(rawDrafts)) {
      const trimmed = raw.trim()
      if (trimmed === "" || !Number.isFinite(Number(trimmed))) return true
      if (k in cfg && String(cfg[k as keyof Cfg] ?? "") !== trimmed) {
        // 对于单位换算键，cfg 里存毫秒，已写入 cfg 则由 savedSnapshot 捕获；未完成小数如 "1." 则标脏
        if (trimmed.endsWith(".")) return true
      }
    }
    return false
  }, [cfg, rawDrafts])

  const dirty = Boolean(
    cfg &&
    savedSnapshot &&
    (JSON.stringify(cfg) !== savedSnapshot ||
      tgChatDraft.trim().length > 0 ||
      qqbotChatDraft.trim().length > 0 ||
      clearedSecrets.size > 0 ||
      hasRawDraftDiff)
  )

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [dirty])

  return {
    cfg,
    dirty,
    setCfg,
    updateField,
    fieldValue,
    unitValue,
    updateUnitMs,
    updateSecret,
    clearSecret,
    undoClearSecret,
    isSecretCleared,
    hasSavedSecret,
    resetDraft,
    groups,
    groupsLoading,
    admins,
    adminsLoading,
    enabledQqIds,
    enabledTgIds,
    enabledQqBotIds,
    adminQq,
    toggleGroup,
    adminLabel,
    toggleExtraAt,
    groupName,
    tgChatDraft,
    setTgChatDraft,
    addTgChat,
    removeTgChat,
    tgTokenConfigured,
    tgBypassWarn,
    tgChannel,
    tgChatTitle,
    qqbotChatDraft,
    setQqbotChatDraft,
    addQqBotGroup,
    removeQqBotGroup,
    qqbotConfigured,
    qqbotChannel,
    setAdminChannel,
    setAdminChatId,
    adminGroupOptions,
    adminTgOptions,
    busy,
    save,
    error,
    reload,
  }
}

export type ConfigForm = Omit<ReturnType<typeof useConfigForm>, "cfg"> & {
  cfg: Cfg
}
