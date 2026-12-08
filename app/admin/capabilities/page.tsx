"use client"

import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { CapabilitiesPanel } from "@/components/admin/config/capabilities-panel"

export default function CapabilitiesPage() {
  return (
    <PageShell>
      <PageHeader
        title="能力"
        description="当前加载的插件、技能、MCP 与工具权限。"
      />
      <CapabilitiesPanel />
    </PageShell>
  )
}
