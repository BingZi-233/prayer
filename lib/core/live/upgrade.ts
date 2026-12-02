import type { IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import { WebSocketServer, type WebSocket } from "ws"
import { timingSafeEqualStr } from "../auth.ts"
import { expectedOrigin, isSameOriginRequest } from "../http-security.ts"
import { liveHub } from "./hub.ts"
import { LIVE_PATH } from "./topics.ts"

/**
 * /api/live 的 WS 升级入口,只由 server.ts 调用(Node 原生加载,不经 Next 打包)。
 * HTTP 升级请求不经过 proxy.ts,鉴权在这里按 proxy.ts 同一规则复刻。
 */

export const LIVE_PING_MS = 30_000

export type LiveUpgradeDecision =
  { ok: true } | { ok: false; status: 401 | 403; reason: string }

function cookieValue(cookieHeader: string | null, name: string) {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq < 0) continue
    if (part.slice(0, eq).trim() !== name) continue
    const raw = part.slice(eq + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return undefined
}

/**
 * 鉴权规则(与 proxy.ts 一致):
 * - 未设 ADMIN_TOKEN:生产拒绝,开发放行;
 * - x-admin-token 正确:放行(非浏览器客户端,无 ambient 凭据);
 * - cookie admin_token 正确:必须同源 Origin —— 浏览器跨站发起 WS 握手会自动带
 *   cookie 且不受 CORS 约束(CSWSH),所以这里比 proxy 对 GET 更严。
 */
export function authorizeLiveUpgrade(
  requestUrl: string,
  headers: Headers,
  env: { ADMIN_TOKEN?: string; NODE_ENV?: string; TRUST_PROXY?: string }
): LiveUpgradeDecision {
  const token = env.ADMIN_TOKEN
  if (!token) {
    return env.NODE_ENV === "production"
      ? { ok: false, status: 403, reason: "生产环境未设置 ADMIN_TOKEN" }
      : { ok: true }
  }
  const header = headers.get("x-admin-token")
  if (header != null && timingSafeEqualStr(header, token)) return { ok: true }
  const cookie = cookieValue(headers.get("cookie"), "admin_token")
  if (cookie == null || !timingSafeEqualStr(cookie, token)) {
    return { ok: false, status: 401, reason: "未授权" }
  }
  const expected = expectedOrigin(
    requestUrl,
    headers,
    env.TRUST_PROXY === "true"
  )
  if (!isSameOriginRequest({ url: requestUrl, headers }, expected)) {
    return { ok: false, status: 403, reason: "跨站请求被拒绝" }
  }
  return { ok: true }
}

export function headersFromNode(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null) continue
    for (const item of Array.isArray(value) ? value : [value]) {
      headers.append(key, item)
    }
  }
  return headers
}

/**
 * 协议判定与 Next 自身一致(node_modules/next/dist/server/lib/router-utils/
 * resolve-routes.js):socket 加密或 x-forwarded-proto 含 https 即为 https。
 * 反代(Cloudflare 等)在前面终结 TLS 时 socket 是明文,只看 encrypted 会把
 * 期望 Origin 算成 http://,与浏览器的 https:// 不符,握手被当跨站拒掉。
 */
export function requestUrlOf(
  req: Pick<IncomingMessage, "url" | "socket">,
  headers: Headers
): string {
  const encrypted =
    (req.socket as { encrypted?: boolean }).encrypted === true ||
    (headers.get("x-forwarded-proto") ?? "").includes("https")
  const host = headers.get("host")?.split(",")[0]?.trim() || "localhost"
  try {
    return new URL(req.url ?? "/", `${encrypted ? "https" : "http"}://${host}`)
      .href
  } catch {
    return `http://localhost${LIVE_PATH}`
  }
}

export function isLiveUpgradePath(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  const q = rawUrl.indexOf("?")
  return (q < 0 ? rawUrl : rawUrl.slice(0, q)) === LIVE_PATH
}

function reject(socket: Duplex, status: 401 | 403, reason: string): void {
  const text = status === 401 ? "Unauthorized" : "Forbidden"
  const body = Buffer.from(reason)
  socket.once("finish", () => socket.destroy())
  socket.end(
    `HTTP/1.1 ${status} ${text}\r\n` +
      "Connection: close\r\n" +
      "Content-Type: text/plain; charset=utf-8\r\n" +
      `Content-Length: ${body.length}\r\n\r\n` +
      body.toString()
  )
}

type AliveSocket = WebSocket & { __liveAlive?: boolean }

const g = globalThis as unknown as {
  __prayerLiveWss?: {
    wss: WebSocketServer
    ping: ReturnType<typeof setInterval>
  }
}

function liveServer(): WebSocketServer {
  if (g.__prayerLiveWss) return g.__prayerLiveWss.wss
  // 浏览器不发业务消息,收端负载压到最小。
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const ping = setInterval(() => {
    for (const ws of wss.clients as Set<AliveSocket>) {
      if (ws.__liveAlive === false) {
        ws.terminate()
        continue
      }
      ws.__liveAlive = false
      ws.ping()
    }
  }, LIVE_PING_MS)
  ping.unref()
  wss.on("connection", (ws: AliveSocket) => {
    ws.__liveAlive = true
    ws.on("pong", () => {
      ws.__liveAlive = true
    })
    const remove = liveHub.addClient({ send: (data) => ws.send(data) })
    ws.on("close", remove)
    ws.on("error", () => {
      remove()
      ws.terminate()
    })
  })
  g.__prayerLiveWss = { wss, ping }
  return wss
}

/** server.ts 的 upgrade 事件入口;调用方先用 isLiveUpgradePath 分流。 */
export function handleLiveUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer
): void {
  socket.on("error", () => socket.destroy())
  const headers = headersFromNode(req)
  const decision = authorizeLiveUpgrade(requestUrlOf(req, headers), headers, {
    ADMIN_TOKEN: process.env.ADMIN_TOKEN,
    NODE_ENV: process.env.NODE_ENV,
    TRUST_PROXY: process.env.TRUST_PROXY,
  })
  if (!decision.ok) {
    reject(socket, decision.status, decision.reason)
    return
  }
  const wss = liveServer()
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req))
}
