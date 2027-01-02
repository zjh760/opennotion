import { useEffect, useRef, type KeyboardEvent } from 'react'

import type { Block, BlockKind, PageMeta } from '../types'
import { blockText, nextKind } from '../lib/blocks'
import { flattenWithNumbers, type RenderItem } from '../lib/tree'
import { matchShortcut } from '../lib/shortcuts'

interface Props {
  page: PageMeta
  blocks: Block[]
  focusIndex: number | null
  onFocusHandled: () => void
  onRename: (title: string) => void
  onPatch: (id: string, text: string) => void
  onInsertAfter: (id: string | null, kind: BlockKind, text: string) => void
  onDelete: (id: string) => void
  onToggle: (id: string, checked: boolean) => void
  onConvert: (id: string, kind: BlockKind, text: string) => void
  onSelect: (block: Block) => void
  selectedId: string | null
}

const PLACEHOLDER: Record<string, string> = {
  paragraph: '输入内容，或按 / 前先试试 Markdown 快捷键',
  heading_1: '标题 1',
  heading_2: '标题 2',
  heading_3: '标题 3',
  bulleted_list_item: '列表项',
  numbered_list_item: '列表项',
  to_do: '待办',
  quote: '引用',
  code: '代码',
  callout: '标注',
}

export default function Editor(props: Props) {
  const { blocks, focusIndex, onFocusHandled } = props
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focusIndex === null) return
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-idx="${focusIndex}"] [contenteditable]`,
    )
    if (el) {
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    }
    onFocusHandled()
  }, [focusIndex, blocks, onFocusHandled])

  const items = flattenWithNumbers(blocks)

  return (
    <div className="main">
      <div className="doc">
        <TitleEditor page={props.page} onRename={props.onRename} />
        <div className="doc-meta">
          <span className="badge">{blocks.length} 个块</span>
          <span>·</span>
          <span>编辑会先进本地意图队列，再攒批写回</span>
        </div>

        <div className="blocks" ref={rootRef}>
          {items.map((item) => (
            <BlockRow key={item.block.id} item={item} {...props} />
          ))}
        </div>

        <div className="hint">
          行首输入 <span className="kbd">#</span> <span className="kbd">##</span>{' '}
          <span className="kbd">-</span> <span className="kbd">1.</span>{' '}
          <span className="kbd">[]</span> <span className="kbd">&gt;</span> 后敲空格；
          <span className="kbd">```</span> 切代码块。
        </div>
      </div>
    </div>
  )
}

function TitleEditor({ page, onRename }: { page: PageMeta; onRename: (t: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (el && el.textContent !== page.title) el.textContent = page.title
  }, [page.id, page.title])

  return (
    <div
      ref={ref}
      className="doc-title"
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      onBlur={(e) => onRename(e.currentTarget.textContent ?? '')}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

function BlockRow({
  item,
  onPatch,
  onInsertAfter,
  onDelete,
  onToggle,
  onConvert,
  onSelect,
}: Props & { item: RenderItem }) {
  const { block, depth, index, orderNo } = item
  const ref = useRef<HTMLDivElement>(null)
  const text = blockText(block)

  // 只在外部数据变化时回写 DOM，避免打字过程中光标被重置
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.textContent !== text) el.textContent = text
  }, [text, block.id])

  const kind = block.kind.type
  const editable = !block.readonly && kind !== 'divider' && kind !== 'unknown'

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const current = ref.current?.textContent ?? ''

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      onInsertAfter(block.id, nextKind(block.kind), '')
      return
    }

    if (e.key === 'Backspace' && current === '') {
      e.preventDefault()
      if (block.kind.type !== 'paragraph') {
        onConvert(block.id, { type: 'paragraph' }, '')
      } else {
        onDelete(block.id)
      }
      return
    }

    if (e.key === ' ') {
      const hit = matchShortcut(`${current} `)
      if (hit) {
        e.preventDefault()
        onConvert(block.id, hit.kind, hit.keep)
      }
      return
    }

    if (e.key === '`' && `${current}\`` === '```') {
      e.preventDefault()
      onConvert(block.id, { type: 'code', language: 'plain text' }, '')
    }
  }

  const prefix = (() => {
    if (block.kind.type === 'bulleted_list_item') return '•'
    if (block.kind.type === 'numbered_list_item') return `${orderNo}.`
    return null
  })()

  if (kind === 'divider') {
    return (
      <div className="block" data-kind="divider" data-idx={index}>
        <hr />
      </div>
    )
  }

  if (kind === 'unknown') {
    return (
      <div className="block readonly" data-kind="unknown" data-idx={index}>
        <div className="block-content">
          [未支持的块：{block.kind.type === 'unknown' ? block.kind.raw_type : ''}] {text}
        </div>
      </div>
    )
  }

  return (
    <div
      className="block"
      data-kind={kind}
      data-idx={index}
      style={{ marginLeft: depth * 22 }}
    >
      <div className="block-gutter">
        <button
          className="gutter-btn"
          title="在下方插入"
          onClick={() => onInsertAfter(block.id, { type: 'paragraph' }, '')}
        >
          +
        </button>
      </div>

      {block.kind.type === 'to_do' ? (
        <label className="block-check">
          <input
            type="checkbox"
            checked={block.kind.checked}
            onChange={(e) => onToggle(block.id, e.target.checked)}
          />
        </label>
      ) : kind === 'callout' ? (
        <span className="callout-emoji">
          {block.kind.type === 'callout' ? block.kind.emoji : '💡'}
        </span>
      ) : (
        prefix && <span className="block-prefix">{prefix}</span>
      )}

      <div
        ref={ref}
        className={`block-content ${
          block.kind.type === 'to_do' && block.kind.checked ? 'done' : ''
        }`}
        contentEditable={editable}
        suppressContentEditableWarning
        spellCheck={false}
        data-placeholder={PLACEHOLDER[kind] ?? ''}
        style={editable ? undefined : { cursor: 'default' }}
        onFocus={() => onSelect(block)}
        onInput={(e) => onPatch(block.id, e.currentTarget.textContent ?? '')}
        onKeyDown={handleKeyDown}
      />
    </div>
  )
}
