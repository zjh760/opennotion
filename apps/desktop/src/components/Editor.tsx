import { BlockNoteView } from '@blocknote/mantine'
import { useCreateBlockNote } from '@blocknote/react'
import { useEffect, useRef } from 'react'

import '@blocknote/mantine/style.css'

import { diffToIntents, fromNoteBlocks, toNoteBlocks } from '../lib/blocknote-map'
import type { Block, Intent, PageMeta } from '../types'

/** 编辑停止多久之后把差异编译成意图发出去 */
const COMMIT_DELAY = 700

interface Props {
  page: PageMeta
  blocks: Block[]
  /** 外部重新拉取数据后 +1，编辑器据此重建文档 */
  syncToken: number
  onIntents: (intents: Intent[]) => void
  onRename: (title: string) => void
  onCursor: (blockId: string, text: string) => void
}

export default function Editor({
  page,
  blocks,
  syncToken,
  onIntents,
  onRename,
  onCursor,
}: Props) {
  const editor = useCreateBlockNote({
    initialContent: toNoteBlocks(blocks) as never,
  })

  // 上一次和服务端对齐的状态，diff 的基准
  const known = useRef<Block[]>(blocks)
  const commitTimer = useRef<number | null>(null)
  const cursorTimer = useRef<number | null>(null)

  // 切页面或外部重新同步时重建文档。
  // 自己的编辑不回灌，否则光标会被不断重置。
  useEffect(() => {
    known.current = blocks
    editor.replaceBlocks(editor.document, toNoteBlocks(blocks) as never)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, syncToken])

  useEffect(() => {
    return () => {
      if (commitTimer.current !== null) window.clearTimeout(commitTimer.current)
      if (cursorTimer.current !== null) window.clearTimeout(cursorTimer.current)
    }
  }, [])

  // 光标位置单独一个更短的防抖，AI 要用它当作用对象。
  // 不能只靠 onChange：点进另一个块并没有改动文档，但作用对象已经变了。
  const emitCursor = () => {
    if (cursorTimer.current !== null) window.clearTimeout(cursorTimer.current)
    cursorTimer.current = window.setTimeout(() => {
      try {
        const pos = (editor as unknown as {
          getTextCursorPosition: () => { block: Record<string, unknown> }
        }).getTextCursorPosition()
        if (pos?.block) {
          const b = pos.block as { id: string; content?: unknown[] }
          onCursor(b.id, textOfInline(b.content))
        }
      } catch {
        // 光标不在编辑器里时忽略
      }
    }, 180)
  }

  const handleChange = () => {
    emitCursor()

    if (commitTimer.current !== null) window.clearTimeout(commitTimer.current)
    commitTimer.current = window.setTimeout(() => {
      const next = fromNoteBlocks(editor.document as never)
      const intents = diffToIntents(known.current, next, page.id)
      if (intents.length === 0) return
      known.current = next
      onIntents(intents)
    }, COMMIT_DELAY)
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-background">
      <div className="animate-rise mx-auto flex w-full max-w-3xl flex-col gap-5 px-10 pt-12 pb-28">
        <TitleEditor page={page} onRename={onRename} />

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="rounded border border-border bg-card px-1.5 py-0.5">
            Notion 块
          </span>
          <span>·</span>
          <span>编辑会先算成意图，再攒批写回</span>
        </div>

        <div className="bn-host">
          <BlockNoteView
            editor={editor}
            theme="light"
            onChange={handleChange}
            onSelectionChange={emitCursor}
          />
        </div>

        <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          输入
          <kbd className="rounded border border-border bg-card px-1 font-mono text-[10px]">
            /
          </kbd>
          唤出块类型菜单，
          <kbd className="rounded border border-border bg-card px-1 font-mono text-[10px]">
            #
          </kbd>
          后加空格变标题，拖动左侧手柄可排序。
        </p>
      </div>
    </div>
  )
}

function textOfInline(content: unknown[] | undefined): string {
  if (!content) return ''
  return content
    .map((c) => {
      const item = c as { type?: string; text?: string }
      return item.type === 'text' ? item.text ?? '' : ''
    })
    .join('')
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
      className="font-heading text-3xl leading-tight font-semibold tracking-tight text-foreground outline-none"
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
