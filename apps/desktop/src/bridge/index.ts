import type { Intent, PageContent, PageMeta, SearchHit, User } from '../types'
import { MockBridge } from './mock'
import { TauriBridge } from './tauri'

/**
 * UI 只认这个接口。
 *
 * 之所以要有两层实现：Tauri 宿主里走真 Rust 核心（MockAdapter / RestAdapter），
 * 浏览器里走纯前端镜像，好让 UI 能在没有桌面壳的环境下开发调试。
 * 两者行为契约一致，方法名与参数都对应 Rust 侧的 trait。
 */
export interface Bridge {
  readonly kind: 'tauri' | 'mock'
  listPages(): Promise<PageMeta[]>
  getPage(id: string): Promise<PageContent>
  applyIntents(intents: Intent[]): Promise<void>
  search(query: string): Promise<SearchHit[]>
  me(): Promise<User>
  reset?(): Promise<void>
}

export function createBridge(): Bridge {
  const inTauri =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  return inTauri ? new TauriBridge() : new MockBridge()
}
