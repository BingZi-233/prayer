import { createServer } from "node:http"
import next from "next"
import {
  handleLiveUpgrade,
  isLiveUpgradePath,
} from "./lib/core/live/upgrade.ts"

/**
 * 自定义入口:`next start` 不暴露 http server、route handler 也不支持 WS 升级,
 * 管理后台实时刷新(/api/live)只能挂在这里。其余请求与升级(dev HMR)原样交给 Next。
 * 由 Node 原生类型剥离直接运行(`node server.ts`),只能用可擦除 TS 语法。
 */
const dev = process.env.NODE_ENV !== "production"
const hostname = process.env.HOSTNAME || "0.0.0.0"
const port = Number.parseInt(process.env.PORT || "3000", 10)

// `next` CLI 会设这个变量(node_modules/next/dist/bin/next),custom server 不经过 CLI。
// 不设的话 instrumentation.ts 的 register() 直接 return,agent 不会启动。
process.env.NEXT_RUNTIME ||= "nodejs"

const app = next({ dev, hostname, port })
const handle = app.getRequestHandler()

await app.prepare()
const nextUpgrade = app.getUpgradeHandler()

/** custom server 覆写的内部可信客户端地址头(外部传入同名头会被无条件剥除) */
const INTERNAL_SOCKET_IP_HEADER = "x-prayer-socket-ip"

const server = createServer((req, res) => {
  delete req.headers[INTERNAL_SOCKET_IP_HEADER]
  if (req.socket?.remoteAddress) {
    req.headers[INTERNAL_SOCKET_IP_HEADER] = req.socket.remoteAddress
  }
  void handle(req, res)
})

server.on("upgrade", (req, socket, head) => {
  if (isLiveUpgradePath(req.url)) {
    handleLiveUpgrade(req, socket, head)
    return
  }
  void nextUpgrade(req, socket, head)
})

server.listen(port, hostname, () => {
  console.log(
    `> Ready on http://${hostname}:${port} (${dev ? "development" : "production"})`
  )
  // 生产模式下 custom server 不在启动时注册 instrumentation(`next start` 会),
  // 要等第一个请求进来才注册。QQ/TG 消息不走 HTTP,所以这里自己发一个请求,
  // 让 agent 随进程一起启动。
  if (!dev) {
    const host =
      hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname
    fetch(`http://${host}:${port}/health/live`).catch((e: unknown) => {
      console.error("[server] 预热请求失败,agent 要等首个请求才会启动:", e)
    })
  }
})
