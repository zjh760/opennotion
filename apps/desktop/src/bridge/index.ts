import type { Intent, PageContent, PageMeta, SearchHit, User } from '../types'
import { MockBridge } from './mock'
import { TauriBridge } from './tauri'

export interface AuthState {
  configured: boolean
  source: 'mock' | 'token'
  workspace?: string | null
  account?: string | null
}

export interface TokenResult {
  ok: boolean
  message: string
  workspace?: string | null
  account?: string | null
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
  reset?(): Promise<void>
}

export function createBridge(): Bridge {
  const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  return inTauri ? new TauriBridge() : new MockBridge()
}
