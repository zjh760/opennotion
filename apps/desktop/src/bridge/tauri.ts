import { invoke } from '@tauri-apps/api/core'

import type { Bridge } from './index'
import type { Intent, PageContent, PageMeta, SearchHit, User } from '../types'

/**
 * 桌面壳里的桥。每个方法对应 src-tauri 里一个 #[tauri::command]，
 * 命令再调用 notion-core 的 MockAdapter / RestAdapter。
 */
export class TauriBridge implements Bridge {
  readonly kind = 'tauri' as const

  async listPages(): Promise<PageMeta[]> {
    return invoke<PageMeta[]>('list_pages')
  }

  async getPage(id: string): Promise<PageContent> {
    return invoke<PageContent>('get_page', { pageId: id })
  }

  /** 意图原样交给 Rust：编译、合并、限流、重试都在那边。 */
  async applyIntents(intents: Intent[]): Promise<void> {
    await invoke('apply_intents', { intents })
  }

  async search(query: string): Promise<SearchHit[]> {
    return invoke<SearchHit[]>('search', { query })
  }

  async me(): Promise<User> {
    return invoke<User>('me')
  }

  async reset(): Promise<void> {
    await invoke('reset_demo')
  }
}
