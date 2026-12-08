"use client"

import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SectionCard } from "@/components/admin/section-card"

import { msToMin, msToHr } from "./form-values"
import type { ConfigForm } from "./use-config-form"

export function ReflectSettings({
  cfg,
  updateField,
  fieldValue,
  unitValue,
  updateUnitMs,
}: Pick<
  ConfigForm,
  "cfg" | "updateField" | "fieldValue" | "unitValue" | "updateUnitMs"
>) {
  return (
    <SectionCard
      title="反思(知识沉淀)"
      description="从人工答复提炼知识。时间单位：分钟 / 小时。"
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="reflectScanMin">扫描间隔(分钟)</FieldLabel>
          <Input
            id="reflectScanMin"
            inputMode="numeric"
            value={unitValue("reflectScanMs", msToMin(cfg.reflectScanMs))}
            onChange={(e) =>
              updateUnitMs("reflectScanMs", e.target.value, 60_000)
            }
          />
          <FieldDescription>默认 5 分钟。</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="reflectLookbackMin">回看窗口(分钟)</FieldLabel>
          <Input
            id="reflectLookbackMin"
            inputMode="numeric"
            value={unitValue(
              "reflectLookbackMs",
              msToMin(cfg.reflectLookbackMs)
            )}
            onChange={(e) =>
              updateUnitMs("reflectLookbackMs", e.target.value, 60_000)
            }
          />
          <FieldDescription>默认 120 分钟(2 小时)。</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="reflectSettleMin">静置阈值(分钟)</FieldLabel>
          <Input
            id="reflectSettleMin"
            inputMode="numeric"
            value={unitValue("reflectSettleMs", msToMin(cfg.reflectSettleMs))}
            onChange={(e) =>
              updateUnitMs("reflectSettleMs", e.target.value, 60_000)
            }
          />
          <FieldDescription>默认 10 分钟。</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="reflectWindowMax">单窗最大消息数</FieldLabel>
          <Input
            id="reflectWindowMax"
            inputMode="numeric"
            value={fieldValue("reflectWindowMax")}
            onChange={(e) => updateField("reflectWindowMax", e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="reflectPromoteHr">自动升格周期(小时)</FieldLabel>
          <Input
            id="reflectPromoteHr"
            inputMode="numeric"
            value={unitValue("reflectPromoteMs", msToHr(cfg.reflectPromoteMs))}
            onChange={(e) =>
              updateUnitMs("reflectPromoteMs", e.target.value, 3_600_000)
            }
          />
          <FieldDescription>
            Agent 评审高质量反思并固化为正式文档。默认 24 小时。设 0 关闭。
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="reflectPromoteMinEntries">
            升格最少候选
          </FieldLabel>
          <Input
            id="reflectPromoteMinEntries"
            inputMode="numeric"
            value={fieldValue("reflectPromoteMinEntries")}
            onChange={(e) =>
              updateField("reflectPromoteMinEntries", e.target.value)
            }
          />
          <FieldDescription>
            候选(已入库未升格)达到此数才调 LLM。默认 1。
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="reflectPromoteMaxPerRun">
            单轮最多升格
          </FieldLabel>
          <Input
            id="reflectPromoteMaxPerRun"
            inputMode="numeric"
            value={fieldValue("reflectPromoteMaxPerRun")}
            onChange={(e) =>
              updateField("reflectPromoteMaxPerRun", e.target.value)
            }
          />
          <FieldDescription>防止一次升格过多。默认 5。</FieldDescription>
        </Field>
      </FieldGroup>
    </SectionCard>
  )
}
