import { describe, it, expect, beforeEach } from "vitest"
import { runModelTask } from "@/lib/model/model-task"
import { usageStats } from "@/lib/model/stats/usage"
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk"

type QueryFn = typeof sdkQuery
type QueryParams = Parameters<QueryFn>[0]

beforeEach(() => usageStats.reset())

function captureQuery(text = '{"ok":true}') {
  let seen: QueryParams | undefined
  const queryFn = ((args: QueryParams) => {
    seen = args
    return (async function* () {
      yield {
        type: "assistant",
        message: { content: [{ type: "text", text }] },
      }
      yield {
        type: "result",
        subtype: "success",
        total_cost_usd: 0,
        usage: { input_tokens: 1, output_tokens: 1 },
      }
    })()
  }) as QueryFn
  return {
    queryFn,
    get seen() {
      return seen
    },
  }
}

describe("runModelTask", () => {
  it("骨架:noTool + thinking disabled + maxTurns 2,不强加 schema", async () => {
    const cap = captureQuery()
    const r = await runModelTask({
      site: "intent",
      systemPrompt: "sys",
      prompt: "hello",
      timeoutMs: 1_000,
      queryFn: cap.queryFn,
    })
    expect(r.text).toBe('{"ok":true}')
    const o = cap.seen?.options as Record<string, unknown>
    expect(o.tools).toEqual([])
    expect(o.skills).toEqual([])
    expect(o.strictMcpConfig).toBe(true)
    expect(o.mcpServers).toEqual({})
    expect(o.settingSources).toEqual([])
    expect(o.permissionMode).toBe("default")
    expect(o.systemPrompt).toBe("sys")
    expect(o.thinking).toEqual({ type: "disabled" })
    expect(o.maxTurns).toBe(2)
    expect(o.outputFormat).toBeUndefined()
    expect(o.abortController).toBeInstanceOf(AbortController)
    expect(cap.seen?.prompt).toBe("hello")
  })

  it("透传 outputFormat 与调用方 abortController,不另建", async () => {
    const cap = captureQuery()
    const abortController = new AbortController()
    const outputFormat = { type: "json_schema", schema: { type: "object" } }
    await runModelTask({
      site: "topic",
      systemPrompt: "s",
      prompt: "p",
      timeoutMs: 1_000,
      queryFn: cap.queryFn,
      outputFormat,
      abortController,
    })
    const o = cap.seen?.options as Record<string, unknown>
    expect(o.outputFormat).toEqual(outputFormat)
    expect(o.abortController).toBe(abortController)
  })

  it("未传入 controller 时内部自建,正常结算后 abort", async () => {
    const cap = captureQuery()
    await runModelTask({
      site: "intent",
      systemPrompt: "s",
      prompt: "p",
      timeoutMs: 1_000,
      queryFn: cap.queryFn,
    })
    const ac = (cap.seen?.options as { abortController?: AbortController })
      .abortController
    expect(ac).toBeInstanceOf(AbortController)
    expect(ac!.signal.aborted).toBe(true)
  })

  it("调用方传入的 controller 在结算后也同样被 abort", async () => {
    const cap = captureQuery()
    const abortController = new AbortController()
    await runModelTask({
      site: "topic",
      systemPrompt: "s",
      prompt: "p",
      timeoutMs: 1_000,
      queryFn: cap.queryFn,
      abortController,
    })
    const o = cap.seen?.options as { abortController?: AbortController }
    expect(o.abortController).toBe(abortController)
    expect(abortController.signal.aborted).toBe(true)
  })

  it("默认 canUseTool:StructuredOutput allow,其它 deny", async () => {
    const cap = captureQuery()
    await runModelTask({
      site: "answerability",
      systemPrompt: "s",
      prompt: "p",
      timeoutMs: 1_000,
      queryFn: cap.queryFn,
    })
    const can = (
      cap.seen?.options as {
        canUseTool: (
          name: string,
          input: Record<string, unknown>
        ) => Promise<{
          behavior: string
          message?: string
          updatedInput?: Record<string, unknown>
        }>
      }
    ).canUseTool
    const so = await can("StructuredOutput", { items: [1] })
    expect(so).toEqual({
      behavior: "allow",
      updatedInput: { items: [1] },
    })
    const bash = await can("Bash", { command: "ls" })
    expect(bash.behavior).toBe("deny")
    expect(bash.message).toBe("本阶段不使用工具")
  })

  it("drainQuery 按 site 记账,原文原样返回(不内置 parse)", async () => {
    const cap = captureQuery("not-json {{{")
    const r = await runModelTask({
      site: "reflect",
      systemPrompt: "s",
      prompt: "p",
      timeoutMs: 1_000,
      queryFn: cap.queryFn,
    })
    expect(r.text).toBe("not-json {{{")
    expect(r.structuredOutput).toBeUndefined()
    expect(usageStats.snapshot().reflect).toMatchObject({
      count: 1,
      input: 1,
      output: 1,
    })
  })

  it("挂起的 queryFn 超时拒绝,并 abort 以取消遗留 SDK 请求", async () => {
    let seenAc: AbortController | undefined
    const queryFn = ((args: QueryParams) => {
      seenAc = (args.options as { abortController?: AbortController })
        ?.abortController
      return (async function* () {
        await new Promise(() => {})
      })()
    }) as QueryFn
    const t0 = Date.now()
    await expect(
      runModelTask({
        site: "promote",
        systemPrompt: "s",
        prompt: "p",
        timeoutMs: 30,
        queryFn,
      })
    ).rejects.toThrow(/^超时\(/)
    expect(Date.now() - t0).toBeLessThan(5_000)
    expect(seenAc).toBeInstanceOf(AbortController)
    expect(seenAc!.signal.aborted).toBe(true)
  })

  it("timeoutMs<=0 关闭超时:挂起任务不会因封装而拒绝", async () => {
    let released = false
    const queryFn = (() =>
      (async function* () {
        await new Promise<void>((resolve) => {
          setTimeout(() => {
            released = true
            resolve()
          }, 20)
        })
        yield {
          type: "assistant",
          message: { content: [{ type: "text", text: "late" }] },
        }
      })()) as unknown as QueryFn
    const r = await runModelTask({
      site: "intent",
      systemPrompt: "s",
      prompt: "p",
      timeoutMs: 0,
      queryFn,
    })
    expect(released).toBe(true)
    expect(r.text).toBe("late")
  })
})
