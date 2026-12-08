import type { Repo } from "../core/db/repo"
import { liveHub } from "../core/live/hub"

export class SessionStore {
  // resumeTtlMs > 0:会话空闲超时则不 resume,下条消息开全新对话。<= 0 关闭。
  constructor(
    private repo: Repo,
    private resumeTtlMs = 0
  ) {}

  resumeId(sessionKey: string): string | undefined {
    return this.repo.getResumeId(sessionKey, this.resumeTtlMs)
  }

  remember(sessionKey: string, sessionId: string): void {
    this.repo.setSessionId(sessionKey, sessionId)
    liveHub.notify("sessions", "status")
  }

  /**
   * 主动补位专用写回:仅写展示用 session_id 与活跃时间，不污染主链路 resume_id。
   */
  rememberProactive(sessionKey: string, sessionId: string): void {
    this.repo.setProactiveSessionId(sessionKey, sessionId)
    liveHub.notify("sessions", "status")
  }

  /**
   * 开启主链路处理回合:刷新 last_user_at / updated_at 并将非人工会话置为 bot_processing，
   * 返回启动时的并发纪元 epoch 与人工状态。
   */
  beginTurn(sessionKey: string): { epoch: number; humanMode: boolean } {
    const state = this.repo.beginTurn(sessionKey)
    liveHub.notify("sessions", "status")
    return state
  }

  /**
   * 带并发纪元守卫的回合提交:若途中已被重置或切入人工模式则返回 false，阻止过时自动回复覆盖状态。
   */
  completeTurnIfEpoch(
    sessionKey: string,
    expectedEpoch: number,
    sessionId?: string
  ): boolean {
    const ok = this.repo.completeTurnIfEpoch(
      sessionKey,
      expectedEpoch,
      sessionId
    )
    if (ok) liveHub.notify("sessions", "status")
    return ok
  }

  isHumanMode(sessionKey: string): boolean {
    return this.repo.isHumanMode(sessionKey)
  }

  /** 仅刷活跃时间(不动 resume 指针与 last_bot_reply_at):主管线接管消息时在 handle 入口调用,
   *  让主动补位压制②在 agent.run 窗口期内也能看见「已接管」,防抢答双发。 */
  touch(sessionKey: string): void {
    this.beginTurn(sessionKey)
  }

  /** 丢弃续接指针(下条开新会话);保留 session_id 供网页查历史。 */
  forgetResume(sessionKey: string): void {
    this.repo.clearResumeId(sessionKey)
    liveHub.notify("sessions", "status")
  }
}
