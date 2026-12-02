/** 推送快照到达时前进代际,在飞 HTTP 落地时对照此值决定是否丢弃。 */
export function advanceGeneration(current: number): number {
  return current + 1
}

/** HTTP 在飞期间若代际已前进(收到过更新的推送),落地的响应视为过期。 */
export function isStaleHttpResponse(
  startedGeneration: number,
  currentGeneration: number
): boolean {
  return startedGeneration !== currentGeneration
}
