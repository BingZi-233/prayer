import { TriangleAlert } from "lucide-react"
import { SectionCard } from "@/components/admin/section-card"

// 最近一次启动或连接错误。
export function LastErrorCard({ lastError }: { lastError: string }) {
  return (
    <SectionCard
      className="shrink-0 border-destructive/50"
      title={
        <span className="flex items-center gap-2 text-destructive">
          <TriangleAlert className="size-4" />
          最近错误
        </span>
      }
      description="服务启动或连接出错，修改配置后会自动重试。"
    >
      <pre className="max-h-24 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap text-muted-foreground">
        {lastError}
      </pre>
    </SectionCard>
  )
}
