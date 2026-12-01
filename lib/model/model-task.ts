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
  /** 调用方按需传入;缺省不 abort */
  abortController?: AbortController
}

/**
 * 无工具 JSON 后台任务的共用执行骨架。
 *
 * 只封装 noToolQueryOptions + thinking:disabled + maxTurns:2 +
 * withTimeout(drainQuery(...))。schema / abort / 解析由调用方保持现状。
 * canUseTool 不覆盖:wrapCanUseToolForStructuredOutput 默认 deny 非
 * StructuredOutput 工具,无 schema 调用点同样默认 deny。
 */
export async function runModelTask(
  params: RunModelTaskParams
): Promise<DrainResult> {
  const {
    site,
    systemPrompt,
    prompt,
    timeoutMs,
    queryFn,
    outputFormat,
    abortController,
  } = params
  return withTimeout(
    timeoutMs,
    drainQuery(
      queryFn({
        prompt,
        options: noToolQueryOptions({
          systemPrompt,
          thinking: { type: "disabled" },
          maxTurns: 2,
          ...(outputFormat !== undefined ? { outputFormat } : {}),
          ...(abortController ? { abortController } : {}),
        }) as never,
      }),
      site
    )
  )
}
