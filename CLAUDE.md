# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

`prayer` 是基于 `@anthropic-ai/claude-agent-sdk` 的 QQ 群客服 Agent,通过 forward WebSocket 连接 NapCat（OneBot 协议）收发消息,外面套一层 Next.js 16 App Router 管理后台。单 Node 进程。代码注释与文档均用简体中文。

## 命令（用 pnpm）

- 开发管理后台 UI：`pnpm dev`（`node server.ts`,custom server 内跑 Next dev）
- 生产：`pnpm build && pnpm start`（或 pm2 走 `pnpm pm:restart` = stop → build → start --update-env；另有 `pm:stop|status|logs`）
- 类型检查：`pnpm typecheck`（`tsc --noEmit`）
- Lint：`pnpm lint` / 格式化：`pnpm format`
- 测试全部：`pnpm test`；单个：`pnpm vitest run tests/lib/conversation/session.test.ts` 或按名 `pnpm vitest run -t "名字"`
- 知识库入库：`pnpm ingest`（读 `data/kb/**` → 本地嵌入 → sqlite-vec,幂等）
- prompt 离线回放：`pnpm prompt:replay`（历史问题 × prompt 变体对比；`--dry-run` 只打印渲染正文）
- DB 运维/安全/KB 质检：`pnpm db:check|db:report|db:backup|db:restore-drill|db:retention`、`pnpm security:permissions`、`pnpm kb:audit|kb:freshness`
- 三件套一键：`pnpm check`（= typecheck + lint + test）

GitHub Actions 在 PR 与 main 推送时运行 `pnpm check` 和生产构建。声称完成前本地仍须跑 `pnpm check`，详细约定见 `docs/development.md`。

**验证构建别覆盖在跑实例的产物**：pm2 的 `server.ts` 直接服务 `.next`；
本机实例还在跑时用 `NEXT_DIST_DIR=.next-verify pnpm build`（已 gitignore）。

## 关键 gotcha（不说会踩）

- **真实 LLM 是 MiniMax-M3,不是 Claude。** 所有 Anthropic 模型档（opus/sonnet/haiku）在 `data/claude-config/settings.json` 的 `env` 块里被映射到 `MiniMax-M3[1m]`（`ANTHROPIC_BASE_URL` 指向 MiniMax 的 Anthropic 兼容端点）。模型 + relay 凭据只在这个文件里,**不在 `.env`**,后台 UI 也不编辑这三项;运行时会剥掉继承来的 `ANTHROPIC_*`。该文件已 gitignore 且含明文 token,勿泄露。**该端点认 Anthropic prompt cache**(2026-09 实测:近 7 天主客服 370 次调用中 218 次 `cache_read>1k`),所以 system prompt 恒定、动态内容全放 user 侧、`tools:[]` 压前缀这些做法有实效,别当无用功删掉。
- **生产严禁 dev 模式(`pnpm dev`)。** claude-agent-sdk 要在真实 Node runtime 调本地 `claude` 二进制,只有 `pnpm build && pnpm start` 才对;dev 的 HMR websocket 跨 LAN 不稳会挂骨架屏。不支持 edge/serverless/Vercel 部署。
- **启动链路 = `server.ts`(custom server)→ Next → `instrumentation.ts`。** `server.ts` 用 Node 24 原生类型剥离直跑(只许可擦除 TS 语法,本地 import 带 `.ts` 扩展),承接 `/api/live` WS 升级,其余升级交 Next(dev HMR)。`instrumentation.ts` 仅在 Node runtime 跑,负责接 DB、config-store、runtime 并拉起 OneBot agent + 后台循环 + WS。管住那一个 node 进程就管住了整个 agent。
- **管理后台实时刷新走 WS 推送,不轮询。** `status`/`overview`/`usage` 经 `/api/live` 直推快照,`logs` 推增量,其余主题仍推失效,客户端 `useLiveQuery` 收到失效后重取 HTTP。`liveHub.notify(topic)` 收集变更,300ms 合并 + 广播间隔 ≥5s;有 provider 的主题在 flush 时算一次快照推给所有连接,新连接立即推一份。新增写入点若影响后台展示,记得 `liveHub.notify` 对应主题(bus 事件已在 `sources.ts` 统一映射);反代须透传 `Upgrade`/`Connection` 头。
- pm2 用 fork 单实例,**不能 cluster**（native better-sqlite3 + 单条 WS 长连接）。`pm:enable/disable` 是 Linux/systemd+sudo,macOS 开发机上不适用。pm2 用 node 直跑 `server.ts`（显式 interpreter: node,无 pnpm 子进程,停止时能精确杀到 node）,max_memory_restart 1G,需 pm2-logrotate。
- 开发跳过 agent 启动：设 `PRAYER_SKIP_RUNTIME_BOOT=1`（仅 development 生效,由 `instrumentation.ts` 的 shouldBootRuntime 判定,见 instrumentation.ts:6）。

## 代码约定

- **路径别名 `@/*` 指向仓库根**,没有 `src/`。
- **Prettier:无分号 + 双引号**(`.prettierrc`,`semi:false`, `singleQuote:false`, `trailingComma:es5`, printWidth 80)。带 prettier-plugin-tailwindcss（class 顺序会重排,勿手动排序）,`cn`/`cva` 视为 tailwind 函数。不匹配 `pnpm format` 会全量重写。
- **测试放 `tests/`（镜像 `lib/` 结构),不与源码同目录** —— `include` 只认 `tests/**/*.test.ts`。
- native 依赖（`better-sqlite3`、`sqlite-vec`、`@huggingface/transformers`、`grammy`)在 `next.config.ts` 的 `serverExternalPackages`,别打包。嵌入用本地 `Xenova/bge-small-zh-v1.5`。
- Next.js 16 与你熟悉的不同,写前先读 `node_modules/next/dist/docs/`（见 AGENTS.md）。

## 仓库结构

根级 `proxy.ts`（Next16 Proxy 层:同源校验/TRUST_PROXY/请求体上限,配合 next.config 的安全 headers）、`app/`（App Router:`/admin/*` 页面 + `/api/*` 与 `/health` `/login` 路由）、`lib/`（五层:`core/` 无依赖的纯工具与地基（SQLite 数据访问与迁移、配置、日志、事件总线、通道词汇、UI 展示纯函数）、`channels/` 通道（QQ/TG,元数据在 `lib/core/chat/channel-meta.ts`）、`model/` 模型基座（SDK 环境与 query options、工具白名单、prompt 构造与 system prompt、drain、嵌入、JSON 输出、超时、用量计量）、`knowledge/` 知识库与反思、`conversation/` 会话与编排（Agent、网关、缓冲区、人工接管、后台循环、pollers）、以及组合根 `runtime.ts` 与 `lib/runtime/`）、`.agents/`（skills 真身所在,`.claude/skills/*` 全是指向它的 symlink）、`plugins/`（`cs`/`packyapi` 本地 MCP server）、`scripts/`（ingest、db-maintenance、check-permissions、KB 质检）、`components/`+`hooks/`（管理后台 UI 组件）、`docs/`（`development.md`/`data-access.md`/`database-operations.md`）、`data/`（数据库、SDK 配置、`data/kb` 知识库、`data/logs` 日志、审计与回放产物,gitignore;启动时从 `docs/kb`、`logs`、`docs/kb-audit`、`.kb-artifacts` 迁入)。

## Git 约定

- 提交用 Conventional Commits(`feat/fix(scope): …`)+ 中文正文,与现有 git log 一致。
- 功能分支开发(`feat/*`),不直接提交 main。
- 纯结构性重构用 `refactor/*` 前缀（目录重组、文件搬迁、切分等不改变行为的改动）。
- 改 agent 核心 / db schema / 后台反思循环前,先出方案再动手。
