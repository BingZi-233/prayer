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
import { SectionCard } from "@/components/admin/section-card"
import { ChannelDot } from "@/components/channel-dot"
import { SecretInput } from "./secret-input"

import type { ConfigForm } from "./use-config-form"

export function QqBotSettings({
  cfg,
  setCfg,
  updateSecret,
  clearSecret,
  undoClearSecret,
  isSecretCleared,
  hasSavedSecret,
  enabledQqBotIds,
  qqbotChatDraft,
  setQqbotChatDraft,
  addQqBotGroup,
  removeQqBotGroup,
  qqbotConfigured,
  qqbotChannel,
}: Pick<
  ConfigForm,
  | "cfg"
  | "setCfg"
  | "updateSecret"
  | "clearSecret"
  | "undoClearSecret"
  | "isSecretCleared"
  | "hasSavedSecret"
  | "enabledQqBotIds"
  | "qqbotChatDraft"
  | "setQqbotChatDraft"
  | "addQqBotGroup"
  | "removeQqBotGroup"
  | "qqbotConfigured"
  | "qqbotChannel"
>) {
  const qqbotEnabled = cfg.qqbotEnabled !== false
  return (
    <SectionCard
      title="QQ 官方机器人"
      description="开放平台 API v2（群聊 + 单聊），与 NapCat / OneBot 通道并存。"
      action={
        <div className="flex items-center gap-3">
          {!qqbotEnabled ? (
            <span className="text-xs text-muted-foreground">已停用</span>
          ) : qqbotChannel ? (
            <ChannelDot ch={qqbotChannel} />
          ) : !qqbotConfigured ? (
            <span className="text-xs text-muted-foreground">未配置</span>
          ) : (
            <span className="text-xs text-muted-foreground">状态同步中…</span>
          )}
          <Switch
            id="qqbotEnabled"
            aria-label="启用 QQ 官方机器人"
            checked={qqbotEnabled}
            onCheckedChange={(v) =>
              setCfg({ ...cfg, qqbotEnabled: v === true })
            }
          />
        </div>
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="qqbotAppId">AppID</FieldLabel>
          <Input
            id="qqbotAppId"
            value={cfg.qqbotAppId ?? ""}
            placeholder="开放平台应用 AppID"
            onChange={(e) => setCfg({ ...cfg, qqbotAppId: e.target.value })}
            autoComplete="off"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="qqbotAppSecret">AppSecret</FieldLabel>
          <SecretInput
            id="qqbotAppSecret"
            value={cfg.qqbotAppSecret ?? ""}
            placeholder="留空不修改"
            hasSaved={hasSavedSecret("qqbotAppSecret")}
            cleared={isSecretCleared("qqbotAppSecret")}
            onChange={(v) => updateSecret("qqbotAppSecret", v)}
            onClear={() => clearSecret("qqbotAppSecret")}
            onUndoClear={() => undoClearSecret("qqbotAppSecret")}
          />
          <FieldDescription>
            已保存的密钥以掩码显示,留空或不改动则保留原值;如需暂停运行可关闭右上角开关，无需清空密钥。AppID
            与 AppSecret 均填写且开启开关后才启动本通道。
          </FieldDescription>
          {qqbotChannel?.lastError ? (
            <p className="mt-1 text-sm text-destructive">
              通道异常: {qqbotChannel.lastError}
            </p>
          ) : null}
        </Field>
        <Field orientation="horizontal">
          <Switch
            id="qqbotC2cEnabled"
            checked={cfg.qqbotC2cEnabled === true}
            onCheckedChange={(v) =>
              setCfg({ ...cfg, qqbotC2cEnabled: v === true })
            }
          />
          <FieldLabel htmlFor="qqbotC2cEnabled">允许单聊</FieldLabel>
        </Field>
        <FieldDescription>
          开启后接收并回复 C2C 私聊。单聊不进入群消息反思缓冲，也不走旁路补位。
        </FieldDescription>
        <Field orientation="horizontal">
          <Switch
            id="qqbotBypassEnabled"
            checked={cfg.qqbotBypassEnabled === true}
            onCheckedChange={(v) =>
              setCfg({ ...cfg, qqbotBypassEnabled: v === true })
            }
          />
          <FieldLabel htmlFor="qqbotBypassEnabled">
            群旁路(反思/主动补位)
          </FieldLabel>
        </Field>
        <FieldDescription>
          需在开放平台开通「接收所有群消息」，否则群全量事件不会到达,旁路没有原料。
        </FieldDescription>
        <Field>
          <FieldLabel htmlFor="enabledChatsQqbot">生效群</FieldLabel>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="enabledChatsQqbot"
              value={qqbotChatDraft}
              placeholder="group_openid"
              className="font-mono text-sm"
              onChange={(e) => setQqbotChatDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  addQqBotGroup()
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              onClick={addQqBotGroup}
              className="shrink-0"
            >
              <Plus data-icon="inline-start" />
              添加
            </Button>
          </div>
          {enabledQqBotIds.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {enabledQqBotIds.map((id) => (
                <Badge
                  key={id}
                  variant="secondary"
                  render={
                    <button
                      type="button"
                      onClick={() => removeQqBotGroup(id)}
                      aria-label={`移除生效群 ${id}`}
                    />
                  }
                  className="cursor-pointer gap-1"
                >
                  {id}
                  <X className="size-3" />
                </Badge>
              ))}
            </div>
          )}
          <FieldDescription>
            输入开放平台 group_openid，保存为 g: 前缀。仅这些群里 bot
            才会回复。Enter 或点添加写入,保存时也会合并未点添加的输入。
          </FieldDescription>
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}
