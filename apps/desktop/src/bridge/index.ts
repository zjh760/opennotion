import type { Intent, PageContent, PageMeta, SearchHit, User } from '../types'
import { MockBridge } from './mock'
import { TauriBridge } from './tauri'

export interface AuthState {
  configured: boolean
  source: 'mock' | 'token' | 'oauth'
  workspace?: string | null
  account?: string | null
}

export interface TokenResult {
  ok: boolean
  message: string
  workspace?: string | null
  account?: string | null
}

/** AI 配置的只读视图，不含密钥。 */
export interface AiConfigState {
  configured: boolean
  baseUrl: string
  model: string
}

/** 模型只返回「做什么」和「改成什么」，落到哪个块由前端决定。 */
export interface AiReply {
  action: 'replace' | 'delete' | 'none'
  summary: string
  text: string
}

/**
 * UI 只认这个接口。
 *
 * 两个实现：Tauri 里走真 Rust 核心，浏览器里走纯前端镜像。
 * 这样 UI 能在没有桌面壳的环境下开发，切实现不影响组件代码。
 */
export interface Bridge {
  readonly kind: 'tauri' | 'mock'
  listPages(): Promise<PageMeta[]>
  getPage(id: string): Promise<PageContent>
  applyIntents(intents: Intent[]): Promise<void>
  search(query: string): Promise<SearchHit[]>
  me(): Promise<User>
  authState(): Promise<AuthState>
  setToken(token: string): Promise<TokenResult>
  clearToken(): Promise<TokenResult>
  /** 走 OAuth：开系统浏览器，回调打到本机 127.0.0.1 */
  oauthLogin(clientId: string, clientSecret: string): Promise<TokenResult>
  oauthLogout(): Promise<TokenResult>
  /** access token 过期时静默续期；返回 false 表示没有 OAuth 授权 */
  oauthEnsureFresh(): Promise<boolean>
  aiState(): Promise<AiConfigState>
  setAiConfig(baseUrl: string, model: string, key: string): Promise<AiConfigState>
  clearAiConfig(): Promise<AiConfigState>
  aiPropose(prompt: string, targetText: string): Promise<AiReply>
  /** 绕开封装直接问 Notion 这个 token 能看见什么 */
  probe(): Promise<string[]>
  reset?(): Promise<void>
}

export function createBridge(): Bridge {
  const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  return inTauri ? new TauriBridge() : new MockBridge()
}
