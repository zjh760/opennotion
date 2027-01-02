import type { Block, BlockKind, BlockSeed, Intent, RichText } from '../types'
import { newId } from './id'

/**
 * 我们的 Block 模型 ↔ BlockNote 文档模型 的双向映射。
 *
 * 关键约定：BlockNote 的每个块 id 就是我们的块 id（新建块用 BlockNote 自己生成的
 * 随机 id 当临时 id）。这样 diff 时可以纯靠 id 对齐，不需要猜。
 */

type AnyBlock = Record<string, any>

function richTextFromInline(content: AnyBlock[] | undefined): RichText {
  if (!content?.length) return { spans: [] }
  const spans: RichText['spans'] = []
  for (const item of content) {
    if (item.type === 'text') {
      spans.push({
        text: item.text ?? '',
        bold: item.styles?.bold || undefined,
        italic: item.styles?.italic || undefined,
        strikethrough: item.styles?.strike || undefined,
        code: item.styles?.code || undefined,
      })
    } else if (item.type === 'link') {
      const inner = Array.isArray(item.content) ? item.content[0] : undefined
      spans.push({ text: inner?.text ?? item.href ?? '', link: item.href })
    }
  }
  return { spans: spans.filter((s) => s.text) }
}

function inlineFromRichText(rt: RichText | undefined): AnyBlock[] {
  const spans = rt?.spans ?? []
  return spans
    .filter((s) => s.text)
    .map((s) => {
      const base: AnyBlock = {
        type: 'text',
        text: s.text,
        styles: {
          bold: !!s.bold,
          italic: !!s.italic,
          underline: false,
          strike: !!s.strikethrough,
          code: !!s.code,
        },
      }
      return s.link
        ? { type: 'link', href: s.link, content: [{ ...base, styles: { ...base.styles } }] }
        : base
    })
}

export function plainOf(rt: RichText | undefined): string {
  return (rt?.spans ?? []).map((s) => s.text).join('')
}

/** 我们的块类型 → BlockNote 的 type + props */
function toNoteShape(kind: BlockKind): { type: string; props?: AnyBlock } {
  switch (kind.type) {
    case 'heading_1':
      return { type: 'heading', props: { level: 1 } }
    case 'heading_2':
      return { type: 'heading', props: { level: 2 } }
    case 'heading_3':
      return { type: 'heading', props: { level: 3 } }
    case 'bulleted_list_item':
      return { type: 'bulletListItem' }
    case 'numbered_list_item':
      return { type: 'numberedListItem' }
    case 'to_do':
      return { type: 'checkListItem', props: { checked: kind.checked } }
    case 'quote':
      return { type: 'quote' }
    case 'code':
      return { type: 'codeBlock', props: { language: kind.language } }
    case 'divider':
      return { type: 'divider' }
    // BlockNote 没有 callout 和未知块，降级成正文保住文字；
    // 写回时不会改已有块的类型，所以服务端数据不受影响
    case 'callout':
    case 'unknown':
    case 'paragraph':
    default:
      return { type: 'paragraph' }
  }
}

/** BlockNote 的块 → 我们的块类型 */
function fromNoteShape(node: AnyBlock): BlockKind {
  switch (node.type) {
    case 'heading': {
      const level = Number(node.props?.level ?? 1)
      if (level <= 1) return { type: 'heading_1' }
      if (level === 2) return { type: 'heading_2' }
      return { type: 'heading_3' }
    }
    case 'bulletListItem':
      return { type: 'bulleted_list_item' }
    case 'numberedListItem':
      return { type: 'numbered_list_item' }
    case 'checkListItem':
      return { type: 'to_do', checked: !!node.props?.checked }
    case 'quote':
      return { type: 'quote' }
    case 'codeBlock':
      return { type: 'code', language: String(node.props?.language ?? 'plain text') }
    case 'divider':
      return { type: 'divider' }
    default:
      return { type: 'paragraph' }
  }
}

/** 我们的 Block 树 → BlockNote 的初始内容 */
export function toNoteBlocks(blocks: Block[]): AnyBlock[] {
  return blocks.map((b) => {
    const shape = toNoteShape(b.kind)
    const node: AnyBlock = { id: b.id, type: shape.type, content: inlineFromRichText(b.text) }
    if (shape.props) node.props = shape.props
    if (b.children?.length) node.children = toNoteBlocks(b.children)
    return node
  })
}

/** BlockNote 文档 → 我们的 Block 树 */
export function fromNoteBlocks(nodes: AnyBlock[]): Block[] {
  return nodes.map((n) => ({
    id: n.id,
    kind: fromNoteShape(n),
    text: richTextFromInline(n.content),
    children: n.children?.length ? fromNoteBlocks(n.children) : [],
    readonly: false,
  }))
}

interface Flat {
  id: string
  parentId: string | null
  block: Block
}

function flatten(blocks: Block[], parentId: string | null, out: Flat[]) {
  for (const b of blocks) {
    out.push({ id: b.id, parentId, block: b })
    if (b.children?.length) flatten(b.children, b.id, out)
  }
}

function toSeed(block: Block): BlockSeed {
  return {
    local_id: block.id,
    kind: block.kind,
    text: block.text,
    children: block.children?.map(toSeed),
  }
}

function kindKey(kind: BlockKind): string {
  return kind.type === 'to_do' ? `to_do:${kind.checked}` : kind.type
}

/**
 * 把「编辑后的文档」和「上一次已知的状态」比对，只产出差异意图。
 *
 * 三个限制（都是 Notion API 逼出来的，不是偷懒）：
 * - 改块类型 = 删旧建新，块 id 会变
 * - 改父级 = move_blocks，同样等于删旧建新
 * - 只读块（未知块）的任何差异都被忽略，避免写到不该写的块上
 */
export function diffToIntents(
  prev: Block[],
  next: Block[],
  pageId: string,
): Intent[] {
  const prevFlat: Flat[] = []
  const nextFlat: Flat[] = []
  flatten(prev, null, prevFlat)
  flatten(next, null, nextFlat)

  const prevById = new Map(prevFlat.map((f) => [f.id, f]))
  const nextIds = new Set(nextFlat.map((f) => f.id))

  const updates: Intent[] = []
  const inserts: Intent[] = []
  const moves: Intent[] = []
  const deletes: string[] = []

  // 同一个父级下、连续出现的新块合并成一次 insert，避免锚点指向不存在的块
  let pendingGroup: { parentId: string | null; anchor: string | null; seeds: BlockSeed[] } | null =
    null

  const flushGroup = () => {
    if (pendingGroup && pendingGroup.seeds.length) {
      inserts.push({
        op: 'insert_blocks',
        parent: pendingGroup.parentId ?? pageId,
        after: pendingGroup.anchor,
        blocks: pendingGroup.seeds,
      })
    }
    pendingGroup = null
  }

  for (let i = 0; i < nextFlat.length; i += 1) {
    const cur = nextFlat[i]
    const before = prevById.get(cur.id)

    if (!before) {
      // 新块：找到它前面最近的、两边都存在的同级兄弟做锚点
      let anchor: string | null = null
      for (let j = i - 1; j >= 0; j -= 1) {
        const sib = nextFlat[j]
        if (sib.parentId !== cur.parentId) break
        if (prevById.has(sib.id)) {
          anchor = sib.id
          break
        }
      }
      if (
        pendingGroup &&
        (pendingGroup.parentId !== cur.parentId || pendingGroup.anchor !== anchor)
      ) {
        flushGroup()
      }
      if (!pendingGroup) pendingGroup = { parentId: cur.parentId, anchor, seeds: [] }
      pendingGroup.seeds.push(toSeed(cur.block))
      continue
    }

    flushGroup()

    if (before.block.readonly) continue

    if (before.parentId !== cur.parentId) {
      moves.push({
        op: 'move_blocks',
        ids: [cur.id],
        blocks: [toSeed(cur.block)],
        dest: cur.parentId ?? pageId,
        after: null,
      })
      continue
    }

    if (kindKey(before.block.kind) !== kindKey(cur.block.kind)) {
      // 类型变了，API 只能重建
      deletes.push(cur.id)
      inserts.push({
        op: 'insert_blocks',
        parent: cur.parentId ?? pageId,
        after: cur.id,
        blocks: [toSeed(cur.block)],
      })
      continue
    }

    if (plainOf(before.block.text) !== plainOf(cur.block.text)) {
      updates.push({ op: 'update_block', id: cur.id, patch: { text: cur.block.text } })
    }
  }
  flushGroup()

  for (const f of prevFlat) {
    if (!nextIds.has(f.id) && !f.block.readonly) deletes.push(f.id)
  }

  const intents: Intent[] = []
  if (inserts.length) intents.push(...inserts)
  if (updates.length) intents.push(...updates)
  if (moves.length) intents.push(...moves)
  if (deletes.length) intents.push({ op: 'delete_blocks', ids: deletes })
  return intents
}

/** 新建块用的种子（AI 插入、在末尾追加时使用） */
export function makeSeedFor(kind: BlockKind, text: string): BlockSeed {
  return { local_id: newId('tmp_'), kind, text: { spans: text ? [{ text }] : [] } }
}
