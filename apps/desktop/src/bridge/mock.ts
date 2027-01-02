import demo from '@fixtures/demo.json'

import type { AiConfigState, AiReply, AuthState, Bridge, TokenResult } from './index'
import type {
  Block,
  BlockSeed,
  Intent,
  PageContent,
  PageMeta,
  SearchHit,
  User,
} from '../types'

const STORAGE_KEY = 'opennotion.demo.v2'

interface Store {
  pages: PageMeta[]
  /** page_id -> 已摊平的块；层级由 parent_id 表达，读取时再拼成树 */
  flat: Record<string, Block[]>
}

function flattenTree(
  blocks: Block[],
  pageId: string,
  parent: string | null,
  out: Block[],
) {
  for (const b of blocks) {
    out.push({ ...b, page_id: pageId, parent_id: parent, children: undefined })
    if (b.children?.length) flattenTree(b.children, pageId, b.id, out)
  }
}

function collect(flat: Block[], parent: string | null): Block[] {
  return flat
    .filter((b) => (b.parent_id ?? null) === parent)
    .map((b) => ({ ...b, children: collect(flat, b.id) }))
}

function seedStore(): Store {
  const data = demo as unknown as {
    pages: { meta: PageMeta; blocks: Block[] }[]
  }
  const store: Store = { pages: [], flat: {} }
  for (const page of data.pages) {
    store.pages.push(page.meta)
    const flat: Block[] = []
    flattenTree(page.blocks, page.meta.id, null, flat)
    store.flat[page.meta.id] = flat
  }
  return store
}

function loadStore(): Store {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as Store
  } catch {
    // 本地数据坏了就退回种子数据，不要卡住启动
  }
  return seedStore()
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 浏览器里的桥。它镜像 Rust 侧 MockAdapter 的行为，只用于开发调试，
 * 不参与真实产品路径。加了一点延迟，好让同步状态看得见。
 */
export class MockBridge implements Bridge {
  readonly kind = 'mock' as const
  private store: Store
  private seq = 0
  private latency = 140

  constructor() {
    this.store = loadStore()
  }

  private persist() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.store))
  }

  private nextId(): string {
    this.seq += 1
    return `${Date.now().toString(36)}${this.seq}`
  }

  private pageOf(blockId: string): string | undefined {
    for (const [pageId, blocks] of Object.entries(this.store.flat)) {
      if (blocks.some((b) => b.id === blockId)) return pageId
    }
    return undefined
  }

  async listPages(): Promise<PageMeta[]> {
    await sleep(this.latency)
    return this.store.pages.slice()
  }

  async getPage(id: string): Promise<PageContent> {
    await sleep(this.latency)
    const page = this.store.pages.find((p) => p.id === id)
    if (!page) throw new Error(`页面不存在：${id}`)
    const flat = this.store.flat[id] ?? []
    return { page, blocks: collect(flat, null) }
  }

  async applyIntents(intents: Intent[]): Promise<void> {
    await sleep(this.latency)
    for (const intent of intents) this.applyOne(intent)
    this.persist()
  }

  private applyOne(intent: Intent) {
    switch (intent.op) {
      case 'update_block': {
        const pageId = this.pageOf(intent.id)
        if (!pageId) return
        const block = this.store.flat[pageId].find((b) => b.id === intent.id)
        if (!block) return
        if (intent.patch.text) block.text = intent.patch.text
        if (typeof intent.patch.checked === 'boolean' && block.kind.type === 'to_do') {
          block.kind = { type: 'to_do', checked: intent.patch.checked }
        }
        break
      }

      case 'insert_blocks': {
        const pageId = this.store.flat[intent.parent]
          ? intent.parent
          : this.pageOf(intent.parent)
        if (!pageId) return
        const flat = this.store.flat[pageId]
        const parentRef = intent.parent === pageId ? null : intent.parent

        const incoming: Block[] = []
        const add = (seeds: BlockSeed[], parent: string | null) => {
          for (const s of seeds) {
            const node: Block = {
              // 沿用本地 id：客户端后续的编辑都以它为准。
              // 真 API 会分配新 id，那时的映射由 outbox 负责回写（见 DESIGN.md §6.4）
              id: s.local_id,
              page_id: pageId,
              parent_id: parent,
              kind: s.kind,
              text: s.text,
              readonly: false,
            }
            incoming.push(node)
            if (s.children?.length) add(s.children, node.id)
          }
        }
        add(intent.blocks, parentRef)

        const at = (() => {
          const anchorId = intent.after
          if (anchorId === null || anchorId === undefined) return flat.length
          const idx = flat.findIndex((b) => b.id === anchorId)
          if (idx < 0) return flat.length
          // 跳过锚点块的整棵子树
          let end = idx + 1
          while (end < flat.length) {
            let cursor = flat[end].parent_id ?? null
            let inside = false
            while (cursor) {
              if (cursor === anchorId) {
                inside = true
                break
              }
              cursor = flat.find((b) => b.id === cursor)?.parent_id ?? null
            }
            if (!inside) break
            end += 1
          }
          return end
        })()

        flat.splice(at, 0, ...incoming)
        break
      }

      case 'delete_blocks': {
        for (const id of intent.ids) {
          const pageId = this.pageOf(id)
          if (!pageId) continue
          const flat = this.store.flat[pageId]
          const doomed = new Set([id])
          for (let i = 0; i < flat.length; i += 1) {
            if (doomed.has(flat[i].parent_id ?? '')) doomed.add(flat[i].id)
          }
          this.store.flat[pageId] = flat.filter((b) => !doomed.has(b.id))
        }
        break
      }

      case 'update_page_title': {
        const page = this.store.pages.find((p) => p.id === intent.page)
        if (page) page.title = intent.title
        break
      }

      case 'archive_page': {
        this.store.pages = this.store.pages.filter((p) => p.id !== intent.page)
        delete this.store.flat[intent.page]
        break
      }

      case 'create_page': {
        const id = `page_${this.nextId()}`
        this.store.pages.push({ id, title: intent.title })
        this.store.flat[id] = []
        if (intent.children?.length) {
          this.applyOne({ op: 'insert_blocks', parent: id, after: null, blocks: intent.children })
        }
        break
      }

      case 'move_blocks':
        // 移动 = 删除 + 重建，语义与 Rust 编译器一致
        this.applyOne({ op: 'delete_blocks', ids: intent.ids })
        this.applyOne({
          op: 'insert_blocks',
          parent: intent.dest,
          after: intent.after ?? null,
          blocks: intent.blocks,
        })
        break
    }
  }

  async search(query: string): Promise<SearchHit[]> {
    await sleep(this.latency)
    const q = query.trim().toLowerCase()
    if (!q) return []
    const hits: SearchHit[] = []
    for (const p of this.store.pages) {
      if (p.title.toLowerCase().includes(q)) {
        hits.push({ id: p.id, title: p.title, kind: 'page' })
      }
    }
    for (const [pageId, flat] of Object.entries(this.store.flat)) {
      for (const b of flat) {
        const text = b.text.spans.map((s) => s.text).join('')
        if (text.toLowerCase().includes(q)) {
          hits.push({ id: b.id, title: text.slice(0, 40), kind: `${pageId} · ${b.kind.type}` })
        }
      }
    }
    return hits.slice(0, 20)
  }

  async me(): Promise<User> {
    return { id: 'user_demo', name: '本地演示', workspace: 'opennotion demo' }
  }

  async authState(): Promise<AuthState> {
    return {
      configured: false,
      source: 'mock',
      workspace: 'opennotion demo',
      account: '本地演示',
    }
  }

  /** 浏览器里没有 Rust 侧，也就没有能发起请求的地方，只能直说 */
  async setToken(): Promise<TokenResult> {
    return {
      ok: false,
      message:
        '浏览器调试模式连不了真实 API。请在桌面壳里运行（pnpm tauri dev），再在同一个地方粘贴 token。',
    }
  }

  async clearToken(): Promise<TokenResult> {
    return { ok: true, message: '当前已经是本地演示数据' }
  }

  async oauthLogin(): Promise<TokenResult> {
    return {
      ok: false,
      message:
        '浏览器预览模式没有 Rust 后端，开不了本机回调。请用桌面版，或者直接填 Integration Token。',
    }
  }

  async oauthLogout(): Promise<TokenResult> {
    return { ok: true, message: '当前已经是本地演示数据' }
  }

  async oauthEnsureFresh(): Promise<boolean> {
    return false
  }

  async reset(): Promise<void> {
    localStorage.removeItem(STORAGE_KEY)
    this.store = seedStore()
    this.persist()
  }

  // 浏览器里没有 Rust 宿主，也就没有放密钥的地方。
  // 永远返回「未配置」，AI 自动退回本地规则引擎。
  async aiState(): Promise<AiConfigState> {
    return { configured: false, baseUrl: '', model: '' }
  }

  async setAiConfig(): Promise<AiConfigState> {
    throw new Error('浏览器预览模式无法保存 AI 密钥，请在桌面客户端里配置')
  }

  async clearAiConfig(): Promise<AiConfigState> {
    return { configured: false, baseUrl: '', model: '' }
  }

  async aiPropose(): Promise<AiReply> {
    throw new Error('浏览器预览模式无法调用 AI 接口')
  }

  async probe(): Promise<string[]> {
    return ['浏览器预览模式没有真实连接，无法诊断']
  }
}
