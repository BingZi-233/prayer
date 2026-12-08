"use client"

import { X, Plus } from "lucide-react"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Notice } from "@/components/admin/notice"
import { SectionCard } from "@/components/admin/section-card"
import { ChannelDot } from "@/components/channel-dot"
import { SecretInput } from "./secret-input"

import type { ConfigForm } from "./use-config-form"

export function TgSettings({
  cfg,
  setCfg,
  updateSecret,
  clearSecret,
  undoClearSecret,
  isSecretCleared,
  hasSavedSecret,
  enabledTgIds,
  tgChatDraft,
  setTgChatDraft,
  addTgChat,
  removeTgChat,
  tgTokenConfigured,
  tgBypassWarn,
  tgChannel,
  tgChatTitle,
}: Pick<
  ConfigForm,
  | "cfg"
  | "setCfg"
  | "updateSecret"
  | "clearSecret"
  | "undoClearSecret"
  | "isSecretCleared"
  | "hasSavedSecret"
  | "enabledTgIds"
  | "tgChatDraft"
  | "setTgChatDraft"
  | "addTgChat"
  | "removeTgChat"
  | "tgTokenConfigured"
  | "tgBypassWarn"
  | "tgChannel"
  | "tgChatTitle"
>) {
  const tgEnabled = cfg.tgEnabled !== false
  return (
    <SectionCard
      title="TG 通道"
      description="Telegram Bot Token 与群相关参数。"
      action={
        <div className="flex items-center gap-3">
          {!tgEnabled ? (
            <span className="text-xs text-muted-foreground">已停用</span>
          ) : tgChannel ? (
            <ChannelDot ch={tgChannel} />
          ) : !tgTokenConfigured ? (
            <span className="text-xs text-muted-foreground">未配置</span>
          ) : (
            <span className="text-xs text-muted-foreground">状态同步中…</span>
          )}
          <Switch
            id="tgEnabled"
            aria-label="启用 TG 通道"
            checked={tgEnabled}
            onCheckedChange={(v) => setCfg({ ...cfg, tgEnabled: v === true })}
          />
        </div>
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="telegramBotToken">Bot Token</FieldLabel>
          <SecretInput
            id="telegramBotToken"
            value={cfg.telegramBotToken ?? ""}
            placeholder="留空不修改"
            hasSaved={hasSavedSecret("telegramBotToken")}
            cleared={isSecretCleared("telegramBotToken")}
            onChange={(v) => updateSecret("telegramBotToken", v)}
            onClear={() => clearSecret("telegramBotToken")}
            onUndoClear={() => undoClearSecret("telegramBotToken")}
          />
          <FieldDescription>
            来自
            @BotFather。已保存的密钥以掩码显示,留空或不改动则保留原值;如需暂停运行可关闭右上角开关，无需清空密钥。
          </FieldDescription>
          {tgChannel?.lastError ? (
            <p className="mt-1 text-sm text-destructive">
              通道异常: {tgChannel.lastError}
            </p>
          ) : null}
          {tgBypassWarn ? (
            <div className="mt-2">
              <Notice
                variant="warning"
                title="旁路已降级（Privacy / bypass 关闭）"
                description={`反思与主动补位可能不可用。请在 @BotFather 关闭 Group Privacy Mode 并重新拉 bot 进群。${tgChannel?.detail ? ` (${tgChannel.detail})` : ""}`}
              />
            </div>
          ) : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="enabledChatsTg">生效群</FieldLabel>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="enabledChatsTg"
              value={tgChatDraft}
              placeholder="Chat ID,如 -1001234567890"
              className="font-mono text-sm"
              onChange={(e) => setTgChatDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  addTgChat()
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              onClick={addTgChat}
              className="shrink-0"
            >
              <Plus data-icon="inline-start" />
              添加
            </Button>
          </div>
          {enabledTgIds.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {enabledTgIds.map((id) => {
                const title = tgChatTitle(id)
                const label = title ? `${title} (${id})` : id
                return (
                  <Badge
                    key={id}
                    variant="secondary"
                    render={
                      <button
                        type="button"
                        onClick={() => removeTgChat(id)}
                        aria-label={`移除生效群 ${label}`}
                      />
                    }
                    className="cursor-pointer gap-1"
                  >
                    {label}
                    <X className="size-3" />
                  </Badge>
                )
              })}
            </div>
          )}
          <FieldDescription>
            仅这些群里 bot 才会回复。id 按字符串保存(可负号);Enter
            或点添加写入,保存时也会合并未点添加的输入。也可在「生效会话」页一键开关。
          </FieldDescription>
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}
