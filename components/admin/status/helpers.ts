import type { Status } from "@/components/live-provider"
import { CHANNEL_META } from "@/lib/core/chat/channel-meta"
import type { ChannelId } from "@/lib/core/chat/types"

const STATE_LABEL: Record<string, string> = {
  running: "运行中",
  degraded: "降级",
  stopped: "已停止",
  starting: "启动中",
  error: "错误",
}

export function statusLabel(state: string): string {
  return STATE_LABEL[state] ?? "未知"
}

function channelOf(s: Status, id: ChannelId) {
  return s.channels.find((c) => c.id === id)
}

export function channelMetric(s: Status | null, id: ChannelId) {
  const meta = CHANNEL_META[id]
  const ch = s ? channelOf(s, id) : undefined
  const connected = !!ch && ch.connected && !ch.lastError
  const present = !!ch
  const errored = !!ch?.lastError
  // 停机/启动中 status.channels 为空:不能据此判「未配置」
  const offline = !!s && !present && runtimeOffline(s)
  return {
    label: `${meta.label} 通道`,
    value: !s
      ? "—"
      : offline
        ? s.state === "starting"
          ? "启动中"
          : "未运行"
        : !present
          ? "未配置"
          : connected
            ? "已连接"
            : errored
              ? "异常"
              : "断开",
    hint: meta.statusHint,
    warn:
      !!s && ((present && !connected) || (offline && s.state !== "starting")),
  }
}

/** 运行时未处于 running/degraded:此时 channels 为空不代表未配置 */
export function runtimeOffline(s: Status): boolean {
  return s.state !== "running" && s.state !== "degraded"
}
