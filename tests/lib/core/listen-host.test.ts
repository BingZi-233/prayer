import { createServer } from "node:http"
import net from "node:net"
import { describe, expect, it } from "vitest"
import { resolveServerHosts } from "@/lib/core/listen-host"

function connect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const timer = setTimeout(() => {
      socket.destroy()
      resolve(false)
    }, 500)
    socket.once("connect", () => {
      clearTimeout(timer)
      socket.end()
      resolve(true)
    })
    socket.once("error", () => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

describe("resolveServerHosts", () => {
  it("leaves the listen host unset so Node can bind both stacks", () => {
    expect(resolveServerHosts(undefined)).toEqual({
      siteHostname: "localhost",
      probeHost: "127.0.0.1",
    })
    expect(resolveServerHosts("")).toEqual({
      siteHostname: "localhost",
      probeHost: "127.0.0.1",
    })
  })

  it("treats wildcard strings as all interfaces, not an IPv4-only bind", () => {
    for (const raw of ["0.0.0.0", "::", " 0.0.0.0 ", "[::]"]) {
      expect(resolveServerHosts(raw)).toEqual({
        siteHostname: "localhost",
        probeHost: "127.0.0.1",
      })
    }
  })

  it("keeps a specific address for both the socket and the site hostname", () => {
    expect(resolveServerHosts("127.0.0.1")).toEqual({
      bindHost: "127.0.0.1",
      siteHostname: "127.0.0.1",
      probeHost: "127.0.0.1",
    })
    expect(resolveServerHosts("[::1]")).toEqual({
      bindHost: "::1",
      siteHostname: "::1",
      probeHost: "[::1]",
    })
  })

  it("accepts IPv4 and IPv6 loopback when the default host is used", async () => {
    const server = createServer()
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, resolveServerHosts(undefined).bindHost, () => resolve())
    })
    const addr = server.address()
    expect(addr).toMatchObject({ port: expect.any(Number) })
    if (!addr || typeof addr === "string") return
    const [v4, v6] = await Promise.all([
      connect("127.0.0.1", addr.port),
      connect("::1", addr.port),
    ])
    await new Promise<void>((resolve) => server.close(() => resolve()))
    expect(v4).toBe(true)
    expect(v6).toBe(true)
  })
})
