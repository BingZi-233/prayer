"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { fetchApi } from "@/lib/core/http-client"
import {
  SDK_SECRET_ENV_KEYS,
  type SdkSecretEnvKey,
  type SdkSettingsPatch,
  type SdkSettingsView,
} from "@/lib/core/config/sdk-settings"

export type SdkScalarStringKey = {
  [K in keyof SdkSettingsView]: SdkSettingsView[K] extends string ? K : never
}[keyof SdkSettingsView]

export type SdkNumericKey =
  | "cleanupPeriodDays"
  | "skillListingMaxDescChars"
  | "skillListingBudgetFraction"

export type SdkBooleanKey = {
  [K in keyof SdkSettingsView]: SdkSettingsView[K] extends boolean ? K : never
}[keyof SdkSettingsView]

const SECRET_VIEW_FIELD: Record<
  SdkSecretEnvKey,
  "anthropicAuthToken" | "anthropicApiKey"
> = {
  ANTHROPIC_AUTH_TOKEN: "anthropicAuthToken",
  ANTHROPIC_API_KEY: "anthropicApiKey",
}

export function useSdkSettingsForm() {
  const [settings, setSettings] = useState<SdkSettingsView | null>(null)
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadVersion, setLoadVersion] = useState(0)
  const [rawDrafts, setRawDrafts] = useState<Record<string, string>>({})
  const [clearedSecrets, setClearedSecrets] = useState<Set<SdkSecretEnvKey>>(
    new Set()
  )

  const reload = () => setLoadVersion((v) => v + 1)

  useEffect(() => {
    const controller = new AbortController()
    fetchApi<SdkSettingsView>("/api/sdk-settings", {
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return
        if (!res.ok) {
          setError(res.error || "SDK 设置加载失败")
          return
        }
        setSettings(res.data)
        setSavedSnapshot(JSON.stringify(res.data))
        setRawDrafts({})
        setClearedSecrets(new Set())
        setError(null)
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "SDK 设置加载失败")
        }
      })
    return () => controller.abort()
  }, [loadVersion])

  function updateString(key: SdkScalarStringKey, value: string) {
    if (!settings) return
    setSettings({ ...settings, [key]: value })
  }

  function updateBoolean(key: SdkBooleanKey, value: boolean) {
    if (!settings) return
    setSettings({ ...settings, [key]: value })
  }

  function updateNumber(key: SdkNumericKey, raw: string) {
    if (!settings) return
    setRawDrafts((prev) => ({ ...prev, [key]: raw }))
    const trimmed = raw.trim()
    if (trimmed !== "") {
      const parsed = Number(trimmed)
      if (Number.isFinite(parsed)) {
        setSettings({ ...settings, [key]: parsed })
      }
    }
  }

  function numberValue(key: SdkNumericKey): string {
    if (Object.prototype.hasOwnProperty.call(rawDrafts, key)) {
      return rawDrafts[key]
    }
    return settings ? String(settings[key]) : ""
  }

  function updateSecret(envKey: SdkSecretEnvKey, value: string) {
    if (!settings) return
    if (value.trim() !== "") {
      setClearedSecrets((prev) => {
        if (!prev.has(envKey)) return prev
        const next = new Set(prev)
        next.delete(envKey)
        return next
      })
    }
    const field = SECRET_VIEW_FIELD[envKey]
    setSettings({ ...settings, [field]: value })
  }

  function clearSecret(envKey: SdkSecretEnvKey) {
    if (!settings) return
    setClearedSecrets((prev) => {
      const next = new Set(prev)
      next.add(envKey)
      return next
    })
    const field = SECRET_VIEW_FIELD[envKey]
    setSettings({ ...settings, [field]: "" })
  }

  function undoClearSecret(envKey: SdkSecretEnvKey) {
    if (!settings || !savedSnapshot) return
    const saved = JSON.parse(savedSnapshot) as SdkSettingsView
    setClearedSecrets((prev) => {
      if (!prev.has(envKey)) return prev
      const next = new Set(prev)
      next.delete(envKey)
      return next
    })
    const field = SECRET_VIEW_FIELD[envKey]
    setSettings({ ...settings, [field]: saved[field] })
  }

  function isSecretCleared(envKey: SdkSecretEnvKey): boolean {
    return clearedSecrets.has(envKey)
  }

  function hasSavedSecret(envKey: SdkSecretEnvKey): boolean {
    if (!savedSnapshot) return false
    const saved = JSON.parse(savedSnapshot) as SdkSettingsView
    const val = saved[SECRET_VIEW_FIELD[envKey]]
    return typeof val === "string" && val.trim().length > 0
  }

  function resetDraft() {
    if (!savedSnapshot) return
    setSettings(JSON.parse(savedSnapshot) as SdkSettingsView)
    setRawDrafts({})
    setClearedSecrets(new Set())
  }

  const hasRawDraftDiff = useMemo(() => {
    if (!settings) return false
    for (const [, raw] of Object.entries(rawDrafts)) {
      const trimmed = raw.trim()
      if (trimmed === "" || !Number.isFinite(Number(trimmed))) return true
      if (trimmed.endsWith(".")) return true
    }
    return false
  }, [settings, rawDrafts])

  const dirty = Boolean(
    settings &&
    savedSnapshot &&
    (JSON.stringify(settings) !== savedSnapshot ||
      clearedSecrets.size > 0 ||
      hasRawDraftDiff)
  )

  async function save(silentSuccess = false): Promise<boolean> {
    if (!settings) return false
    for (const [, raw] of Object.entries(rawDrafts)) {
      const trimmed = raw.trim()
      if (trimmed === "" || !Number.isFinite(Number(trimmed))) {
        toast.error("SDK 数字配置项未填写完整，请检查后再保存")
        return false
      }
    }
    setBusy(true)
    try {
      const payload: SdkSettingsPatch = {
        ...settings,
        ...(clearedSecrets.size > 0
          ? { clearSecrets: Array.from(clearedSecrets) }
          : {}),
      }
      for (const envKey of SDK_SECRET_ENV_KEYS) {
        const field = SECRET_VIEW_FIELD[envKey]
        const val = payload[field]
        if (typeof val === "string" && val.includes("•")) {
          delete payload[field]
        }
      }

      const res = await fetchApi<SdkSettingsView>("/api/sdk-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        toast.error(`SDK 设置保存失败：${res.error}`)
        return false
      }
      setSettings(res.data)
      setSavedSnapshot(JSON.stringify(res.data))
      setRawDrafts({})
      setClearedSecrets(new Set())
      if (!silentSuccess) {
        toast.success("SDK 设置已保存")
      }
      return true
    } catch (err) {
      toast.error(
        `SDK 设置保存失败：${err instanceof Error ? err.message : String(err)}`
      )
      return false
    } finally {
      setBusy(false)
    }
  }

  return {
    settings,
    setSettings,
    error,
    busy,
    dirty,
    reload,
    resetDraft,
    save,
    updateString,
    updateBoolean,
    updateNumber,
    numberValue,
    updateSecret,
    clearSecret,
    undoClearSecret,
    isSecretCleared,
    hasSavedSecret,
  }
}

export type SdkSettingsForm = Omit<
  ReturnType<typeof useSdkSettingsForm>,
  "settings"
> & {
  settings: SdkSettingsView
}
