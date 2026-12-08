"use client"

import { useState } from "react"
import { Eye, EyeOff, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

export function SecretInput({
  id,
  value,
  placeholder,
  hasSaved,
  cleared,
  onChange,
  onClear,
  onUndoClear,
}: {
  id: string
  value: string
  placeholder?: string
  hasSaved: boolean
  cleared: boolean
  onChange: (next: string) => void
  onClear: () => void
  onUndoClear: () => void
}) {
  const [revealed, setRevealed] = useState(false)
  const isMasked = value.includes("•")

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="min-w-0 flex-1 bg-background">
          <InputGroupInput
            id={id}
            type={isMasked || revealed ? "text" : "password"}
            value={value}
            placeholder={
              cleared ? "保存后将清空原密钥（或直接输入新密钥）" : placeholder
            }
            onChange={(e) => onChange(e.target.value)}
            autoComplete="off"
          />
          {!isMasked && value.length > 0 && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                type="button"
                size="icon-xs"
                onClick={() => setRevealed((r) => !r)}
                aria-label={revealed ? "隐藏密钥" : "显示密钥"}
              >
                {revealed ? <EyeOff /> : <Eye />}
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        {hasSaved && !cleared && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClear}
            className="shrink-0"
          >
            <Trash2 data-icon="inline-start" />
            清空密钥
          </Button>
        )}
        {cleared && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onUndoClear}
            className="shrink-0"
          >
            <RotateCcw data-icon="inline-start" />
            撤销清空
          </Button>
        )}
      </div>
      {cleared && (
        <p className="text-xs text-destructive">
          已标记清空：点击「保存并生效」后将移除服务端已保存的密钥。
        </p>
      )}
    </div>
  )
}
