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

const app = next({ dev, hostname, port })
const handle = app.getRequestHandler()

await app.prepare()
const nextUpgrade = app.getUpgradeHandler()

const server = createServer((req, res) => {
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
})
