import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { getAppContext } from "@/lib/core/app-context"
import { ok, fail, safeApiError } from "@/lib/core/api"
import { bus } from "@/lib/core/bus"
import { resolveRuntimeChatConfig } from "@/lib/core/chat/enabled-chats"
import {
  legacySessionKeyToCanonical,
  parseSessionKey,
} from "@/lib/core/chat/ids"
import { readJsonSchema } from "@/lib/core/http-security"
import { withAdminMutationAudit } from "@/lib/core/admin-audit-route"
import { HandoffService } from "@/lib/conversation/state/handoff-service"

function sessionContext() {
  const { repo, cfg } = getAppContext()
  return { repo, cfg, resumeTtlMs: cfg.resumeTtlMs }
}

export async function GET(): Promise<NextResponse> {
  try {
    const { repo: sessionRepo, resumeTtlMs } = sessionContext()
    // 虚拟滚动列表用不到全量历史;会话表随 (群,用户) 只增不减,给个上限防逐年变重
    return NextResponse.json(
      ok(sessionRepo.listSessions(resumeTtlMs, Date.now(), 500))
    )
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}

// 会话操作:
//   {action:"reset_all"}                      → 清所有会话 resume_id
//   {action:"reset", key:"g:u"}               → 清单个会话 resume_id
//   {action:"start_handoff", key, summary?}   → 后台手动转人工接管(暂停 AI 自动答)
//   {action:"resume_handoff", key}            → 恢复自动答(关 human_mode)
//   {action:"resume_handoff_batch", keys}     → 批量恢复自动答
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reset_all") }),
  z.object({ action: z.literal("reset"), key: z.string().min(1) }),
  z.object({
    action: z.literal("start_handoff"),
    key: z.string().min(1),
    summary: z.string().max(500).optional(),
  }),
  z.object({ action: z.literal("resume_handoff"), key: z.string().min(1) }),
  z.object({
    action: z.literal("resume_handoff_batch"),
    keys: z.array(z.string().min(1)).min(1).max(100),
  }),
])

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const parsed = await readJsonSchema(req, actionSchema)
    if (!parsed.ok) return parsed.response
    const { repo, cfg } = sessionContext()
    const actionMap = {
      reset_all: "sessions.reset_all",
      reset: "sessions.reset",
      start_handoff: "sessions.start_handoff",
      resume_handoff: "sessions.resume_handoff",
      resume_handoff_batch: "sessions.resume_handoff_batch",
    } as const
    return withAdminMutationAudit(
      repo,
      {
        action: actionMap[parsed.data.action],
        route: "/api/sessions",
        method: "POST",
      },
      () => {
        const data = parsed.data
        if (data.action === "reset_all") {
          const reset = repo.clearAllResumeIds()
          return NextResponse.json(ok({ reset }))
        }
        if (data.action === "reset") {
          repo.clearResumeId(data.key)
          return NextResponse.json(ok({ reset: 1 }))
        }
        if (data.action === "start_handoff") {
          if (repo.isHumanMode(data.key)) {
            return NextResponse.json(fail("会话已处于人工接待中"), {
              status: 409,
            })
          }
          const sessionRef = parseSessionKey(
            legacySessionKeyToCanonical(data.key)
          )
          if (!sessionRef) {
            return NextResponse.json(fail("会话标识格式无效"), { status: 400 })
          }
          const { adminSurface } = resolveRuntimeChatConfig(cfg)
          const service = new HandoffService(repo)
          const res = service.requestHandoff({
            sessionKey: data.key,
            channel: sessionRef.channel,
            chatId: sessionRef.chatId,
            userId: sessionRef.userId,
            lastQuestion: data.summary,
            reason: "ui",
            adminSurface,
            notifyUser: true,
            notifyAdmin: Boolean(adminSurface),
          })
          if (!res.changed) {
            return NextResponse.json(fail("切入人工接待未完成"), {
              status: 409,
            })
          }
          return NextResponse.json(ok({ handedOff: 1 }))
        }
        if (data.action === "resume_handoff_batch") {
          const { adminSurface } = resolveRuntimeChatConfig(cfg)
          const service = new HandoffService(repo)
          let resumed = 0
          for (const key of data.keys) {
            const hadListener = bus.emit("handoff.resumed", {
              sessionKey: key,
              by: "ui",
            })
            if (!hadListener && typeof repo.transaction === "function") {
              if (
                service.resumeHandoff({
                  sessionKey: key,
                  by: "ui",
                  adminSurface,
                  notifyUser: false,
                  notifyAdmin: false,
                }).changed
              ) {
                resumed++
              }
            } else if (!repo.isHumanMode(key)) {
              resumed++
            }
          }
          return NextResponse.json(ok({ resumed }))
        }

        if (!repo.isHumanMode(data.key))
          return NextResponse.json(fail("会话未处于人工接待中"), {
            status: 409,
          })

        const hadListener = bus.emit("handoff.resumed", {
          sessionKey: data.key,
          by: "ui",
        })
        if (!hadListener) {
          if (typeof repo.transaction === "function") {
            const { adminSurface } = resolveRuntimeChatConfig(cfg)
            const service = new HandoffService(repo)
            service.resumeHandoff({
              sessionKey: data.key,
              by: "ui",
              adminSurface,
              notifyUser: false,
              notifyAdmin: false,
            })
          } else {
            return NextResponse.json(fail("人工接待处理器未就绪"), {
              status: 503,
            })
          }
        }

        if (repo.isHumanMode(data.key))
          return NextResponse.json(fail("恢复自动答未完成"), { status: 503 })

        return NextResponse.json(ok({ resumed: 1 }))
      }
    )
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}
