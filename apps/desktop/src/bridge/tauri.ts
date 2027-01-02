import { invoke } from '@tauri-apps/api/core'

import type { AiConfigState, AiReply, AuthState, Bridge, TokenResult } from './index'
import type { Intent, PageContent, PageMeta, SearchHit, User } from '../types'

/**
 * 桌面壳里的桥。每个方法对应 src-tauri 里一个 #[tauri::command]。
 *
 * token 只往 Rust 送一次，之后再也不会回到前端。
 */
export class TauriBridge implements Bridge {
  readonly kind = 'tauri' as const

  async listPages(): Promise<PageMeta[]> {
    return invoke<PageMeta[]>('list_pages')
  }

  async getPage(id: string): Promise<PageContent> {
    return invoke<PageContent>('get_page', { pageId: id })
  }

  async applyIntents(intents: Intent[]): Promise<void> {
    await invoke('apply_intents', { intents })
  }

  async search(query: string): Promise<SearchHit[]> {
    return invoke<SearchHit[]>('search', { query })
  }

  async me(): Promise<User> {
    return invoke<User>('me')
  }

  async authState(): Promise<AuthState> {
    return invoke<AuthState>('auth_state')
  }

  async setToken(token: string): Promise<TokenResult> {
    return invoke<TokenResult>('set_token', { token })
  }

  async clearToken(): Promise<TokenResult> {
    return invoke<TokenResult>('clear_token')
  }

  async oauthLogin(clientId: string, clientSecret: string): Promise<TokenResult> {
    return invoke<TokenResult>('oauth_login', { clientId, clientSecret })
  }

  async oauthLogout(): Promise<TokenResult> {
    return invoke<TokenResult>('oauth_logout')
  }

  async oauthEnsureFresh(): Promise<boolean> {
    return invoke<boolean>('oauth_ensure_fresh')
  }

  async reset(): Promise<void> {
    await invoke('reset_demo')
  }

  async aiState(): Promise<AiConfigState> {
    return invoke<AiConfigState>('ai_state')
  }

  async setAiConfig(baseUrl: string, model: string, key: string): Promise<AiConfigState> {
    return invoke<AiConfigState>('set_ai_config', { baseUrl, model, key })
  }

  async clearAiConfig(): Promise<AiConfigState> {
    return invoke<AiConfigState>('clear_ai_config')
  }

  async aiPropose(prompt: string, targetText: string): Promise<AiReply> {
    return invoke<AiReply>('ai_propose', { prompt, targetText })
  }

  async probe(): Promise<string[]> {
    return invoke<string[]>('notion_probe')
  }
}
