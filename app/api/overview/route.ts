import { NextResponse } from "next/server"
import { getOverview } from "@/lib/core/overview"
import { ok, fail, safeApiError } from "@/lib/core/api"

// status 页汇总卡 + 全局角标 + 结果指标
export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json(ok(getOverview()))
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}
