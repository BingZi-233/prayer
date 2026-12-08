import { VirtualList } from "@/components/admin/virtual-list"
import type { ChannelId } from "@/lib/core/chat/types"
import type { Entry } from "./types"
import { EntryRow } from "./entry-row"

export function EntryList({
  entries,
  acting,
  batchActing,
  selectedIds,
  onSelect,
  onAct,
  groupName,
  chatName,
}: {
  entries: Entry[]
  acting: number | null
  batchActing: "approve" | "reject" | null
  selectedIds: ReadonlySet<number>
  onSelect: (id: number, checked: boolean) => void
  onAct: (id: number, action: "approve" | "reject" | "promote") => void
  groupName: (id: number) => string
  chatName?: (channel: ChannelId, chatId: string) => string
}) {
  return (
    <VirtualList
      items={entries}
      getKey={(e) => e.id}
      gap={8}
      className="h-[440px] pr-3"
      renderItem={(e) => (
        <EntryRow
          e={e}
          acting={acting}
          batchActing={batchActing}
          selected={selectedIds.has(e.id)}
          onSelect={(checked) => onSelect(e.id, checked)}
          onAct={onAct}
          groupName={groupName}
          chatName={chatName}
        />
      )}
    />
  )
}
