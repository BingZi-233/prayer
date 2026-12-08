// PM2 进程配置。单进程:custom server(server.ts)承载 Next.js 与管理后台实时 WS(/api/live),
// instrumentation.ts 拉起 OneBot 客服 Agent。
// better-sqlite3(native)+ 单条 NapCat WS 长连接 → 必须 fork 模式、单实例,不可 cluster。
/* eslint-disable @typescript-eslint/no-require-imports -- .cjs 是 pm2 的 CommonJS 配置,require 为合法入口写法 */
const path = require("path")

module.exports = {
  apps: [
    {
      name: "prayer",
      // custom server:`next start` 不暴露 http server,无法处理 /api/live 的 WS 升级。
      // Node 24 原生剥离类型直接跑 .ts;显式 interpreter,避免 pm2 按扩展名找 ts-node。
      // 仍是 node 直跑,无 pnpm 子进程(pm2 停止时能精确杀到 node)。
      script: "server.ts",
      interpreter: "node",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "1G",
      // Next 自身加载 .env*;这里兜底 NODE_ENV 与端口。
      // 监听地址不放这里:默认省略 host,由 Node 做双栈。要绑某一地址再设 HOST。
      // 不要设 HOSTNAME,那是机器名,`pm2 start --update-env` 会把它写进进程。
      env: {
        NODE_ENV: "production",
        PORT: 3000,
      },
      error_file: path.join(__dirname, "data/logs/pm2-error.log"),
      out_file: path.join(__dirname, "data/logs/pm2-out.log"),
      time: true,
      // 需配合 `pm2 install pm2-logrotate`;模块会读取这些字段做轮转
      max_size: "10M",
      retain: 5,
    },
  ],
}
