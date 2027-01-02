import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createBridge } from './bridge'
import { AiChat, AiPanel, type AiMessage } from './components/Ai'
import CommandPalette from './components/CommandPalette'
import Editor from './components/Editor'
import Sidebar from './components/Sidebar'
import TopBar, { type Mode } from './components/TopBar'
import { propose } from './lib/ai'
import { blockText, makeSeed, textRich } from './lib/blocks'
import { newId } from './lib/id'
import {
  findBlock,
  findParentId,
  flattenWithNumbers,
  mapTree,
  subtreeSize,
} from './lib/tree'
import type { Block, BlockKind, Intent, PageMeta, User } from './types'

export default function App() {
  const bridge = useMemo(() => createBridge(), [])

  const [pages, setPages] = useState<PageMeta[]>([])
  const [pageId, setPageId] = useState<string | null>(null)
  const [page, setPage] = useState<PageMeta | null>(null)
  const [blocks, setBlocks] = useState<Block[]>([])
  const [user, setUser] = useState<User | null>(null)

  const [mode, setMode] = useState<Mode>('classic')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [aiOpen, setAiOpen] = useState(true)
  const [paletteOpen, setPaletteOpen] = useState(false)

  const [pending, setPending] = useState(0)
  const [recent, setRecent] = useState(0)
  const [focusIndex, setFocusIndex] = useState<number | null>(null)
  const [selected, setSelected] = useState<Block | null>(null)

  const [aiMessages, setAiMessages] = useState<AiMessage[]>([])
  const [aiBusy, setAiBusy] = useState(false)

  const blocksRef = useRef<Block[]>([])
  useEffect(() => {
    blocksRef.current = blocks
  }, [blocks])

  // ---------- 首屏 ----------

  useEffect(() => {
    void (async () => {
      const [initialPages, me] = await Promise.all([bridge.listPages(), bridge.me()])
      setPages(initialPages)
      setUser(me)
      if (initialPages[0]) setPageId(initialPages[0].id)
    })()
  }, [bridge])

  useEffect(() => {
    if (!pageId) return
    let alive = true
    void (async () => {
      const content = await bridge.getPage(pageId)
      if (!alive) return
      setPage(content.page)
      setBlocks(content.blocks)
      setSelected(null)
    })()
    return () => {
      alive = false
    }
  }, [bridge, pageId])

  const reload = useCallback(async () => {
    if (!pageId) return
    const content = await bridge.getPage(pageId)
    setPage(content.page)
    setBlocks(content.blocks)
    setSelected((prev) => (prev ? findBlock(content.blocks, prev.id) : null))
  }, [bridge, pageId])

  // ---------- 意图队列 ----------

  const pendingRef = useRef(new Map<string, string>())
  const timerRef = useRef<number | null>(null)
  const recentTimerRef = useRef<number | null>(null)

  const flashRecent = useCallback((n: number) => {
    setRecent(n)
    if (recentTimerRef.current !== null) window.clearTimeout(recentTimerRef.current)
    recentTimerRef.current = window.setTimeout(() => setRecent(0), 1800)
  }, [])

  const flush = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const entries = Array.from(pendingRef.current.entries())
    if (entries.length === 0) return
    pendingRef.current.clear()
    setPending(0)

    // 同一个块的多次编辑合并成一次 update_block —— 这就是编译器那一步的前置
    const intents: Intent[] = entries.map(([id, text]) => ({
      op: 'update_block',
      id,
      patch: { text: textRich(text) },
    }))
    await bridge.applyIntents(intents)
    flashRecent(intents.length)
  }, [bridge, flashRecent])

  const patchText = useCallback(
    (id: string, text: string) => {
      setBlocks((prev) => mapTree(prev, id, (b) => ({ ...b, text: textRich(text) })))
      pendingRef.current.set(id, text)
      setPending(pendingRef.current.size)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        void flush()
      }, 900)
    },
    [flush],
  )

  // ---------- 结构操作 ----------

  const insertAfter = useCallback(
    async (targetId: string | null, kind: BlockKind, text: string) => {
      if (!pageId) return
      await flush()
      const current = blocksRef.current
      const flat = flattenWithNumbers(current)
      const parent = targetId ? findParentId(current, targetId) ?? pageId : pageId

      let at = flat.length
      if (targetId) {
        const idx = flat.findIndex((i) => i.block.id === targetId)
        if (idx >= 0) at = idx + subtreeSize(flat, idx)
      }

      await bridge.applyIntents([
        {
          op: 'insert_blocks',
          parent,
          after: targetId,
          blocks: [makeSeed(kind, text)],
        },
      ])
      setFocusIndex(at)
      await reload()
    },
    [bridge, flush, pageId, reload],
  )

  const deleteBlock = useCallback(
    async (id: string) => {
      if (!pageId) return
      const flat = flattenWithNumbers(blocksRef.current)
      if (flat.length <= 1) return
      await flush()
      const idx = flat.findIndex((i) => i.block.id === id)
      await bridge.applyIntents([{ op: 'delete_blocks', ids: [id] }])
      setFocusIndex(Math.max(0, idx - 1))
      await reload()
    },
    [bridge, flush, pageId, reload],
  )

  const toggleTodo = useCallback(
    async (id: string, checked: boolean) => {
      setBlocks((prev) =>
        mapTree(prev, id, (b) =>
          b.kind.type === 'to_do' ? { ...b, kind: { type: 'to_do', checked } } : b,
        ),
      )
      await bridge.applyIntents([{ op: 'update_block', id, patch: { checked } }])
    },
    [bridge],
  )

  const convertBlock = useCallback(
    async (id: string, kind: BlockKind, text: string) => {
      if (!pageId) return
      await flush()
      const current = blocksRef.current
      const flat = flattenWithNumbers(current)
      const idx = flat.findIndex((i) => i.block.id === id)
      if (idx < 0) return
      const parent = findParentId(current, id) ?? pageId
      const size = subtreeSize(flat, idx)

      // 公开 API 改不了块类型，只能「插入新块 + 删掉旧块」。
      // 副作用是块会拿到新 ID，所以焦点要按位置恢复。
      await bridge.applyIntents([
        { op: 'insert_blocks', parent, after: id, blocks: [makeSeed(kind, text)] },
        { op: 'delete_blocks', ids: [id] },
      ])
      setFocusIndex(idx + size - 1)
      await reload()
    },
    [bridge, flush, pageId, reload],
  )

  const renamePage = useCallback(
    async (title: string) => {
      if (!pageId) return
      setPage((p) => (p ? { ...p, title } : p))
      setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, title } : p)))
      await bridge.applyIntents([{ op: 'update_page_title', page: pageId, title }])
    },
    [bridge, pageId],
  )

  const selectPage = useCallback(
    async (id: string) => {
      await flush()
      setPageId(id)
    },
    [flush],
  )

  const resetDemo = useCallback(async () => {
    await bridge.reset?.()
    const ps = await bridge.listPages()
    setPages(ps)
    if (ps[0]) setPageId(ps[0].id)
  }, [bridge])

  // ---------- AI ----------

  const sendAi = useCallback(
    async (text: string) => {
      if (!page) return
      const userMessage: AiMessage = {
        id: newId(),
        role: 'user',
        text,
      }
      setAiMessages((prev) => [...prev, userMessage])
      setAiBusy(true)

      const target = findBlock(blocksRef.current, selected?.id ?? '')
      const result = propose(text, { pageTitle: page.title, target })

      window.setTimeout(() => {
        setAiBusy(false)
        setAiMessages((prev) => [
          ...prev,
          result.kind === 'proposal'
            ? {
                id: newId(),
                role: 'bot',
                text: '',
                proposal: result.proposal,
              }
            : { id: newId(), role: 'bot', text: result.text },
        ])
      }, 260)
    },
    [page, selected],
  )

  const applyProposal = useCallback(
    async (message: AiMessage) => {
      if (!message.proposal) return
      await flush()
      await bridge.applyIntents([message.proposal.intent])
      setAiMessages((prev) =>
        prev.map((m) => (m.id === message.id ? { ...m, applied: true } : m)),
      )
      await reload()
    },
    [bridge, flush, reload],
  )

  const dismissProposal = useCallback((id: string) => {
    setAiMessages((prev) => prev.filter((m) => m.id !== id))
  }, [])

  // ---------- 快捷键 ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
      if (e.key === 'Escape') setPaletteOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const targetLabel = selected ? blockText(selected).slice(0, 36) || '空块' : null

  return (
    <div className="app">
      <TopBar
        page={page ?? undefined}
        mode={mode}
        onMode={setMode}
        pending={pending}
        recent={recent}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen((v) => !v)}
      />

      <div className={`shell ${sidebarOpen ? '' : 'no-sidebar'}`}>
        {sidebarOpen && (
          <Sidebar
            pages={pages}
            currentId={pageId ?? undefined}
            user={user ?? undefined}
            bridgeKind={bridge.kind}
            onSelect={selectPage}
            onReset={resetDemo}
            onOpenPalette={() => setPaletteOpen(true)}
          />
        )}

        {mode === 'classic' ? (
          page ? (
            <Editor
              page={page}
              blocks={blocks}
              focusIndex={focusIndex}
              onFocusHandled={() => setFocusIndex(null)}
              onRename={renamePage}
              onPatch={patchText}
              onInsertAfter={insertAfter}
              onDelete={deleteBlock}
              onToggle={toggleTodo}
              onConvert={convertBlock}
              onSelect={setSelected}
              selectedId={selected?.id ?? null}
            />
          ) : (
            <div className="main">
              <div className="doc">
                <div className="hint">正在加载工作区…</div>
              </div>
            </div>
          )
        ) : (
          <AiChat
            messages={aiMessages}
            busy={aiBusy}
            targetLabel={targetLabel}
            onSend={sendAi}
            onApply={applyProposal}
            onDismiss={dismissProposal}
          />
        )}

        {mode === 'classic' && aiOpen && (
          <AiPanel
            messages={aiMessages}
            busy={aiBusy}
            targetLabel={targetLabel}
            onSend={sendAi}
            onApply={applyProposal}
            onDismiss={dismissProposal}
            onClose={() => setAiOpen(false)}
          />
        )}
      </div>

      {paletteOpen && (
        <CommandPalette
          pages={pages}
          onClose={() => setPaletteOpen(false)}
          onSelectPage={(id) => {
            void selectPage(id)
          }}
          onReset={() => {
            void resetDemo()
          }}
          onAskAi={(question) => {
            setMode('ai')
            void sendAi(question)
          }}
        />
      )}
    </div>
  )
}
