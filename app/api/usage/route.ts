import { NextResponse } from "next/server"
import { getUsageView } from "@/lib/model/stats/usage-view"
import { fail, ok, safeApiError } from "@/lib/core/api"
import { emitErrorSafely } from "@/lib/core/bus"

// 本次进程运行以来的 LLM 用量/缓存命中 + 今日持久化汇总
// 始终返回全部已知调用点(零用量也展示),不再因空数据整表隐藏。
export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json(ok(getUsageView()))
  } catch (err) {
    // A database read failure must not be presented as a healthy response with
    // `daily: null`; callers need a retryable signal while process metrics stay
    // available in logs for diagnosis.
    emitErrorSafely({
      scope: "usage.persistence.read",
      err,
      userVisible: false,
    })
    return NextResponse.json(fail(safeApiError(err, "持久化用量读取失败")), {
      status: 503,
    })
  }
}
