// 本文件在 custom server 入口图里（server.ts → live/upgrade.ts），由 Node 原生 ESM
// 加载。相对路径导入必须带 .ts 扩展名；next/server 只能 type-only import。
import type { NextResponse } from "next/server"

/** Shared request-boundary guards for the admin HTTP surface. */

/** Keep JSON/admin mutations bounded before a parser or schema sees them. */
export const MAX_REQUEST_BODY_BYTES = 1024 * 1024

/** Sentinel returned by readJsonBody when the bounded reader rejects a body. */
export const REQUEST_BODY_TOO_LARGE = Symbol("request-body-too-large")

/** Sentinel returned by readEmptyBody when a body is present on a no-body route. */
export const REQUEST_BODY_PRESENT = Symbol("request-body-present")

export type JsonBody = unknown | typeof REQUEST_BODY_TOO_LARGE

export type EmptyBodyResult =
  null | typeof REQUEST_BODY_TOO_LARGE | typeof REQUEST_BODY_PRESENT

/**
 * Check the advertised size without trusting it as the only protection.
 * Multiple/invalid Content-Length values are rejected as malformed input.
 */
export function contentLengthExceeds(
  headers: Headers,
  maxBytes = MAX_REQUEST_BODY_BYTES
): boolean {
  const raw = headers.get("content-length")
  if (raw == null) return false
  if (!/^\d+$/.test(raw.trim())) return true
  const length = Number(raw)
  return !Number.isSafeInteger(length) || length > maxBytes
}

/**
 * Parse JSON through a bounded stream. This also covers chunked requests that
 * do not provide Content-Length; no route is allowed to buffer an unbounded
 * body before its schema runs.
 */
export async function readJsonBody(
  request: Request,
  maxBytes = MAX_REQUEST_BODY_BYTES
): Promise<JsonBody> {
  if (contentLengthExceeds(request.headers, maxBytes))
    return REQUEST_BODY_TOO_LARGE

  // Next's proxyClientMaxBodySize may terminate a chunked stream exactly at
  // the configured boundary.  A truncated prefix can still be valid JSON, so
  // treat an unadvertised body that reaches the boundary as oversized rather
  // than accepting data we cannot prove was complete.
  const hasAdvertisedLength = request.headers.get("content-length") != null

  if (!request.body) return null

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    reader = request.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes || (!hasAdvertisedLength && total >= maxBytes)) {
        try {
          await reader.cancel()
        } catch {
          // The request is already over the limit; cancellation is best effort.
        }
        return REQUEST_BODY_TOO_LARGE
      }
      chunks.push(value)
    }
  } catch {
    return null
  } finally {
    reader?.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
}

/**
 * Verify that a mutation which has no payload really has no payload.
 *
 * `proxyClientMaxBodySize` only exposes a bounded clone to the route and does
 * not itself fail an oversized request.  Reading just the first non-empty
 * chunk keeps no-body endpoints from accepting a truncated chunked request,
 * without buffering an attacker-controlled stream.
 */
export async function readEmptyBody(
  request: Request,
  maxBytes = MAX_REQUEST_BODY_BYTES
): Promise<EmptyBodyResult> {
  const rawLength = request.headers.get("content-length")
  if (contentLengthExceeds(request.headers, maxBytes))
    return REQUEST_BODY_TOO_LARGE

  // A valid non-zero Content-Length is enough to prove a body exists. Do not
  // wait for or buffer the stream; the route will reject it immediately.
  if (rawLength != null && Number(rawLength.trim()) > 0)
    return REQUEST_BODY_PRESENT
  if (!request.body) return null

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    reader = request.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) return null
      if (!value || value.byteLength === 0) continue
      try {
        await reader.cancel()
      } catch {
        // Cancellation is best effort; the route still rejects the request.
      }
      return value.byteLength > maxBytes
        ? REQUEST_BODY_TOO_LARGE
        : REQUEST_BODY_PRESENT
    }
  } catch {
    // A stream which cannot be proven empty must not reach a side effect.
    return REQUEST_BODY_PRESENT
  } finally {
    reader?.releaseLock()
  }
}

/** Map a no-body guard result to one stable API error/status pair. */
export function emptyBodyFailure(
  result: EmptyBodyResult
): { status: 400 | 413; message: string } | null {
  if (result === null) return null
  return result === REQUEST_BODY_TOO_LARGE
    ? { status: 413, message: "请求体过大" }
    : { status: 400, message: "该接口不接受请求体" }
}

function jsonFail(error: string, status: number): NextResponse {
  return Response.json({ ok: false, error }, { status }) as NextResponse
}

/** 有 JSON 体的路由：有界读取 + schema 校验，失败时给出与原先逐字相同的 413/400。 */
export async function readJsonSchema<T>(
  request: Request,
  schema: {
    safeParse: (
      data: unknown
    ) => { success: true; data: T } | { success: false }
  },
  invalidMessage = "参数非法"
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const body = await readJsonBody(request)
  if (body === REQUEST_BODY_TOO_LARGE)
    return { ok: false, response: jsonFail("请求体过大", 413) }
  const parsed = schema.safeParse(body)
  if (!parsed.success)
    return { ok: false, response: jsonFail(invalidMessage, 400) }
  return { ok: true, data: parsed.data }
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])

export function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase())
}

/**
 * Cookie-authenticated mutations must carry a same-origin Origin or Referer.
 * Header-token clients are handled separately by proxy.ts, so this deliberately
 * stays strict for browser cookies while not imposing CORS policy on GETs.
 */
export function isSameOriginRequest(
  request: Pick<Request, "url" | "headers">,
  expectedOrigin?: string
): boolean {
  const expected = expectedOrigin ?? originFor(request.url)
  if (!expected) return false
  const origin = request.headers.get("origin")?.trim()
  if (origin) return originFor(origin) === expected

  const referer = request.headers.get("referer")?.trim()
  if (!referer) return false
  try {
    return new URL(referer).origin === expected
  } catch {
    return false
  }
}

function originFor(value: string): string | null {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

/**
 * 浏览器视角下本站的 origin,供 isSameOriginRequest 比较。
 * proxy.ts 与 WS 升级(lib/core/live/upgrade.ts)共用。
 */
export function expectedOrigin(
  requestUrl: string,
  headers: Pick<Headers, "get">,
  trustProxy = process.env.TRUST_PROXY === "true"
): string | undefined {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return undefined
  }
  if (!trustProxy) {
    // `-H 0.0.0.0` 绑定时 request.url 的 host 可能是绑定地址,而浏览器用的是
    // 它请求的 Host(localhost 或局域网名)。Host 仍按请求自身协议校验;
    // forwarded host/proto 只在下面显式的代理模式里才信任。
    const host = headers.get("host")?.split(",")[0]?.trim()
    if (host) {
      try {
        return new URL(`${url.protocol}//${host}`).origin
      } catch {
        // Host 畸形时回退到解析出的 origin。
      }
    }
    return url.origin
  }
  const host =
    headers.get("x-forwarded-host")?.split(",")[0]?.trim() || url.host
  const protocol =
    headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    url.protocol.replace(/:$/, "")
  if (!host || (protocol !== "http" && protocol !== "https")) {
    return url.origin
  }
  try {
    return new URL(`${protocol}://${host}`).origin
  } catch {
    return url.origin
  }
}
