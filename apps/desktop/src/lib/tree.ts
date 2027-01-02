import type { Block, BlockKind } from '../types'

export function mapTree(
  blocks: Block[],
  id: string,
  fn: (b: Block) => Block,
): Block[] {
  return blocks.map((b) => {
    if (b.id === id) return fn(b)
    if (b.children?.length) return { ...b, children: mapTree(b.children, id, fn) }
    return b
  })
}

export function removeFromTree(blocks: Block[], id: string): Block[] {
  return blocks
    .filter((b) => b.id !== id)
    .map((b) =>
      b.children?.length ? { ...b, children: removeFromTree(b.children, id) } : b,
    )
}

export function findBlock(blocks: Block[], id: string): Block | null {
  for (const b of blocks) {
    if (b.id === id) return b
    if (b.children?.length) {
      const hit = findBlock(b.children, id)
      if (hit) return hit
    }
  }
  return null
}

export function findParentId(blocks: Block[], id: string, parent: string | null = null): string | null {
  for (const b of blocks) {
    if (b.id === id) return parent
    if (b.children?.length) {
      const hit = findParentId(b.children, id, b.id)
      if (hit !== null) return hit
    }
  }
  return null
}

/** 摊平成渲染序列，同时算出同级序号（有序列表要用） */
export interface RenderItem {
  block: Block
  depth: number
  index: number
  orderNo: number
}

export function flattenWithNumbers(
  blocks: Block[],
  depth = 0,
  out: RenderItem[] = [],
  counters: number[] = [],
): RenderItem[] {
  let counter = counters[depth] ?? 0
  for (const block of blocks) {
    if (block.kind.type === 'numbered_list_item') counter += 1
    else counter = 0
    counters[depth] = counter
    for (let d = depth + 1; d < counters.length; d += 1) counters[d] = 0

    out.push({ block, depth, index: out.length, orderNo: counter })
    if (block.children?.length) {
      flattenWithNumbers(block.children, depth + 1, out, counters)
    }
  }
  return out
}

export function isListKind(kind: BlockKind): boolean {
  return (
    kind.type === 'bulleted_list_item' ||
    kind.type === 'numbered_list_item' ||
    kind.type === 'to_do'
  )
}

/** 包含自己的子树在渲染序列里占多少行 */
export function subtreeSize(items: RenderItem[], index: number): number {
  const depth = items[index].depth
  let n = 1
  for (let i = index + 1; i < items.length && items[i].depth > depth; i += 1) n += 1
  return n
}
