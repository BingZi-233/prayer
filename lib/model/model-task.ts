import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk"
import { drainQuery, type DrainResult } from "./drain"
import { noToolQueryOptions } from "./query-options"
import type { UsageSite } from "./stats/usage"
import { withTimeout } from "./timeout"

export type ModelQueryFn = typeof sdkQuery

export interface RunModelTaskParams {
  site: UsageSite
  systemPrompt: string
  prompt: string
  /** 硬超时毫秒;<=0 关闭(withTimeout 透传) */
  timeoutMs: number
  queryFn: ModelQueryFn
  /** 调用方按需传入;缺省不强加 json_schema */
  outputFormat?: unknown
  /**
   * 调用方按需传入(例如外部取消);缺省则内部自建。
   * 无论来源,结算后都会 abort,以取消遗留 SDK 请求。
   */
  abortController?: AbortController
}

/**
 * 无工具 JSON 后台任务的共用执行骨架。
 *
 * 只封装 noToolQueryOptions + thinking:disabled + maxTurns:2 +
 * withTimeout(drainQuery(...))。未传 abortController 时内部自建;
 * 无论来源,结算后 abort。schema / 解析由调用方保持现状。
 * canUseTool 不覆盖:wrapCanUseToolForStructuredOutput 默认 deny 非
 * StructuredOutput 工具,无 schema 调用点同样默认 deny。
 */
export async function runModelTask(
  params: RunModelTaskParams
): Promise<DrainResult> {
  const { site, systemPrompt, prompt, timeoutMs, queryFn, outputFormat } =
    params
  // 不替换调用方传入的 controller;未传入才自建。结算后 abort 与原先
  // 各调用点的 finally abort 等价:成功时 drain 已结束,超时/抛错时取消遗留请求。
  const abortController = params.abortController ?? new AbortController()
  try {
    return await withTimeout(
      timeoutMs,
      drainQuery(
        queryFn({
          prompt,
          options: noToolQueryOptions({
            systemPrompt,
            thinking: { type: "disabled" },
            maxTurns: 2,
            ...(outputFormat !== undefined ? { outputFormat } : {}),
            abortController,
          }) as never,
        }),
        site
      )
    )
  } finally {
    abortController.abort()
  }
}
