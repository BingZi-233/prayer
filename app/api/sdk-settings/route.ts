import { NextRequest, NextResponse } from "next/server"
import { getAppContext } from "@/lib/core/app-context"
import { ok, fail, safeApiError } from "@/lib/core/api"
import { readJsonSchema } from "@/lib/core/http-security"
import { withAdminMutationAudit } from "@/lib/core/admin-audit-route"
import { serializeRuntimeMutation } from "@/lib/runtime"
import { invalidateCapabilitiesCache } from "@/lib/model/introspect"
import {
  readSdkSettingsView,
  sdkSettingsPatchSchema,
  updateSdkSettings,
} from "@/lib/model/claude-settings"

export async function GET(): Promise<NextResponse> {
  try {
    const { cfg } = getAppContext()
    return NextResponse.json(ok(readSdkSettingsView(cfg.claudeConfigDir)))
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const parsed = await readJsonSchema(req, sdkSettingsPatchSchema)
  if (!parsed.ok) return parsed.response

  let app: ReturnType<typeof getAppContext>
  try {
    app = getAppContext()
  } catch (err) {
    return NextResponse.json(fail(safeApiError(err)), { status: 500 })
  }

  return withAdminMutationAudit(
    app.configRepo,
    {
      action: "sdk-settings.update",
      route: "/api/sdk-settings",
      method: "PUT",
    },
    () =>
      serializeRuntimeMutation(async () => {
        try {
          const latest = getAppContext()
          const updated = updateSdkSettings(
            latest.cfg.claudeConfigDir,
            parsed.data
          )
          invalidateCapabilitiesCache()
          return NextResponse.json(ok(updated))
        } catch (err) {
          return NextResponse.json(fail(safeApiError(err)), { status: 500 })
        }
      })
  )
}
