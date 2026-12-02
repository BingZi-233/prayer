import { NextResponse } from "next/server"
import { logger, presentLogEntry } from "@/lib/core/logger"
import { ok } from "@/lib/core/api"

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(ok(logger.tail().map(presentLogEntry)))
}
