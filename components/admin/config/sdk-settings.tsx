"use client"

import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SectionCard } from "@/components/admin/section-card"

import type { ConfigForm } from "./use-config-form"

export function SdkSettings({
  cfg,
  updateField,
}: Pick<ConfigForm, "cfg" | "updateField">) {
  return (
    <SectionCard
      title="Claude Agent SDK 目录"
      description="指定 settings.json、插件与会话文件所在的配置目录；模型、API 密钥与推理参数请在「模型与 SDK」页签中管理。"
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="claudeConfigDir">CLAUDE_CONFIG_DIR</FieldLabel>
          <Input
            id="claudeConfigDir"
            value={cfg.claudeConfigDir}
            placeholder="./data/claude-config"
            onChange={(e) => updateField("claudeConfigDir", e.target.value)}
          />
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}
