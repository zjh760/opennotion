import type { Block, BlockKind, BlockSeed, RichText } from '../types'
import { newId } from './id'

export function textRich(text: string): RichText {
  return text ? { spans: [{ text }] } : { spans: [] }
}

export function makeSeed(kind: BlockKind, text: string): BlockSeed {
  return {
    local_id: newId('tmp_'),
    kind,
    text: textRich(text),
  }
}

export function blockText(block: Block): string {
  return (block.text.spans ?? []).map((s) => s.text).join('')
}

/** 按 Enter 时新块应该用什么类型：列表延续，其余降级成正文 */
export function nextKind(kind: BlockKind): BlockKind {
  switch (kind.type) {
    case 'bulleted_list_item':
    case 'numbered_list_item':
      return kind
    case 'to_do':
      return { type: 'to_do', checked: false }
    default:
      return { type: 'paragraph' }
  }
}

export function isEditable(block: Block): boolean {
  return !block.readonly && block.kind.type !== 'divider' && block.kind.type !== 'unknown'
}

/** 把树摊平成渲染用的序列，带上层级深度 */
export function flattenForRender(
  blocks: Block[],
  depth = 0,
): { block: Block; depth: number }[] {
  const out: { block: Block; depth: number }[] = []
  for (const b of blocks) {
    out.push({ block: b, depth })
    if (b.children?.length) out.push(...flattenForRender(b.children, depth + 1))
  }
  return out
}

export function formatRelative(iso: string | undefined): string {
  if (!iso) return '刚刚'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '刚刚'
  const diff = Date.now() - then
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}
