"use client"

import { PageShell } from "@/components/admin/page-shell"
import { PageHeader } from "@/components/admin/page-header"
import { PluginsPanel } from "@/components/admin/config/plugins-panel"

export default function PluginsPage() {
  return (
    <PageShell>
      <PageHeader
        title="插件"
        description="安装、更新与启停插件，操作后自动生效；已装插件可启停、更新或卸载。"
      />
      <PluginsPanel />
    </PageShell>
  )
}
