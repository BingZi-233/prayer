/**
 * custom server 的监听地址。
 *
 * 不读 `HOSTNAME`。那是机器名(这台 Mac 是 `*.local`),Docker 里则是容器名。
 * `pm2 start --update-env` 会把当前 shell 的环境写进进程,一旦带上这个变量,
 * `listen` 就只绑到该名字解析出的一个地址。
 *
 * 显式覆盖用 `HOST`。未设置,或设成 `0.0.0.0` / `::` 时,不把 host 传给
 * `listen`。Node 对字符串 `"0.0.0.0"` 只绑 IPv4,而 `localhost` 会先解析到
 * `::1`,纯 IPv6 连接会被拒绝。省略 host 时,有 IPv6 就绑未指定地址 `::`(双栈),
 * 没有 IPv6 则退回 `0.0.0.0`。
 */

export type ServerHosts = {
  /** `server.listen` 的 host。缺省表示全接口,由 Node 选择双栈或 IPv4。 */
  bindHost?: string
  /** `next({ hostname })` 的站点名,只用来拼绝对 URL,不是 socket 绑定地址。 */
  siteHostname: string
  /** 本进程预热请求能连上的地址,IPv6 已按 URL 加上方括号。 */
  probeHost: string
}

function formatHttpHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
}

export function resolveServerHosts(rawHost: string | undefined): ServerHosts {
  const host = rawHost?.trim() ?? ""
  const unbracketed =
    host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
  // 这三个都表示「所有网卡」。显式 0.0.0.0 不能原样传给 listen,否则只有 IPv4。
  if (unbracketed === "" || unbracketed === "0.0.0.0" || unbracketed === "::") {
    return { siteHostname: "localhost", probeHost: "127.0.0.1" }
  }
  return {
    bindHost: unbracketed,
    siteHostname: unbracketed,
    probeHost: formatHttpHost(unbracketed),
  }
}
