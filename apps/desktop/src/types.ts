// 与 crates/notion-core 的 serde 表示一一对应。
// 改这里的时候必须同步改 Rust 侧，否则 Tauri 通道会在反序列化时静默失败。

export type BlockKind =
  | { type: 'paragraph' }
  | { type: 'heading_1' }
  | { type: 'heading_2' }
  | { type: 'heading_3' }
  | { type: 'bulleted_list_item' }
  | { type: 'numbered_list_item' }
  | { type: 'to_do'; checked: boolean }
  | { type: 'quote' }
  | { type: 'code'; language: string }
  | { type: 'callout'; emoji: string }
  | { type: 'divider' }
  | { type: 'unknown'; raw_type: string }

export interface Span {
  text: string
  bold?: boolean
  italic?: boolean
  strikethrough?: boolean
  code?: boolean
  link?: string
}

export interface RichText {
  spans: Span[]
}

export interface Block {
  id: string
  page_id?: string
  parent_id?: string | null
  ord?: number
  kind: BlockKind
  text: RichText
  children?: Block[]
  readonly?: boolean
  base_version?: string
}

export interface PageMeta {
  id: string
  title: string
  icon?: string
  last_edited?: string
  parent_id?: string
}

export interface PageContent {
  page: PageMeta
  blocks: Block[]
}

export interface SearchHit {
  id: string
  title: string
  kind: string
}

export interface User {
  id: string
  name: string
  workspace: string
}

export interface BlockSeed {
  local_id: string
  kind: BlockKind
  text: RichText
  children?: BlockSeed[]
}

export interface BlockPatch {
  text?: RichText
  checked?: boolean
  language?: string
  archived?: boolean
}

export type Intent =
  | { op: 'create_page'; parent: { kind: 'page' | 'block'; id: string } | { kind: 'workspace' }; title: string; children?: BlockSeed[] }
  | { op: 'update_page_title'; page: string; title: string }
  | { op: 'archive_page'; page: string }
  | { op: 'insert_blocks'; parent: string; after?: string | null; blocks: BlockSeed[] }
  | { op: 'update_block'; id: string; patch: BlockPatch }
  | { op: 'delete_blocks'; ids: string[] }
  | { op: 'move_blocks'; ids: string[]; blocks: BlockSeed[]; dest: string; after?: string | null }

export const KIND_LABEL: Record<string, string> = {
  paragraph: '正文',
  heading_1: '标题 1',
  heading_2: '标题 2',
  heading_3: '标题 3',
  bulleted_list_item: '无序列表',
  numbered_list_item: '有序列表',
  to_do: '待办',
  quote: '引用',
  code: '代码',
  callout: '标注',
  divider: '分割线',
  unknown: '未知块',
}

export function plainText(rt: RichText | undefined): string {
  return (rt?.spans ?? []).map((s) => s.text).join('')
}

export function textOf(block: Block): string {
  return plainText(block.text)
}

export function kindName(kind: BlockKind): string {
  return kind.type
}
