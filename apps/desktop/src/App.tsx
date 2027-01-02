import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createBridge, type AuthState } from './bridge'
import { AiChat, AiPanel, type AiMessage } from './components/Ai'
import CommandPalette from './components/CommandPalette'
import Editor from './components/Editor'
import Settings from './components/Settings'
import Sidebar from './components/Sidebar'
import TopBar, { type Mode } from './components/TopBar'
import { propose } from './lib/ai'
import { newId } from './lib/id'
import type { Block, Intent, PageMeta, User } from './types'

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
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [auth, setAuth] = useState<AuthState | null>(null)
  const [pending, setPending] = useState(0)
  const [recent, setRecent] = useState(0)
  const [error, setError] = useState<string | null>(null)

  // 每次从桥里重新拉过数据就 +1，编辑器据此重建文档
  const [syncToken, setSyncToken] = useState(0)
  const [cursor, setCursor] = useState<{ id: string; text: string } | null>(null)

  const [aiMessages, setAiMessages] = useState<AiMessage[]>([])
  const [aiBusy, setAiBusy] = useState(false)

  const recentTimer = useRef<number | null>(null)

  const flash = useCallback((n: number) => {
    setRecent(n)
    if (recentTimer.current !== null) window.clearTimeout(recentTimer.current)
    recentTimer.current = window.setTimeout(() => setRecent(0), 1800)
  }, [])

  // ---------- 启动 ----------

  useEffect(() => {
    void (async () => {
      setAuth(await bridge.authState())
      const ps = await bridge.listPages()
      setPages(ps)
      setUser(await bridge.me().catch(() => null))
      if (ps[0]) setPageId(ps[0].id)
    })()
  }, [bridge])

  useEffect(() => {
    if (!pageId) return
    let alive = true
    void (async () => {
      try {
        const content = await bridge.getPage(pageId)
        if (!alive) return
        setPage(content.page)
        setBlocks(content.blocks)
      } catch (e) {
        setError(String(e))
      }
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
    setSyncToken((t) => t + 1)
  }, [bridge, pageId])

  // ---------- 意图 ----------

  const applyIntents = useCallback(
    async (intents: Intent[]) => {
      if (intents.length === 0) return
      setPending((p) => p + intents.length)
      try {
        await bridge.applyIntents(intents)
        flash(intents.length)
      } catch (e) {
        setError(
          `同步失败：${e instanceof Error ? e.message : String(e)}。改动只在本地，刷新会丢。`,
        )
      } finally {
        setPending((p) => Math.max(0, p - intents.length))
      }
    },
    [bridge, flash],
  )

  const renamePage = useCallback(
    async (title: string) => {
      if (!pageId) return
      setPage((p) => (p ? { ...p, title } : p))
      setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, title } : p)))
      await applyIntents([{ op: 'update_page_title', page: pageId, title }])
    },
    [applyIntents, pageId],
  )

  const selectPage = useCallback((id: string) => {
    setPageId(id)
    setCursor(null)
  }, [])

  const resetDemo = useCallback(async () => {
    await bridge.reset?.()
    const ps = await bridge.listPages()
    setPages(ps)
    if (ps[0]) setPageId(ps[0].id)
  }, [bridge])

  // ---------- 认证 ----------

  const setToken = useCallback(
    async (token: string) => {
      const result = await bridge.setToken(token)
      if (result.ok) {
        setAuth(await bridge.authState())
        const ps = await bridge.listPages()
        setPages(ps)
        setPageId(ps[0]?.id ?? null)
        setPage(null)
        setBlocks([])
      }
      return result
    },
    [bridge],
  )

  const clearToken = useCallback(async () => {
    const result = await bridge.clearToken()
    setAuth(await bridge.authState())
    const ps = await bridge.listPages()
    setPages(ps)
    setPageId(ps[0]?.id ?? null)
    return result
  }, [bridge])

  // ---------- AI ----------

  const sendAi = useCallback(
    async (text: string) => {
      if (!page) return
      setAiMessages((prev) => [
        ...prev,
        { id: newId(), role: 'user', text },
      ])
      setAiBusy(true)

      const result = propose(text, { pageTitle: page.title, target: cursor })

      window.setTimeout(() => {
        setAiBusy(false)
        setAiMessages((prev) => [
          ...prev,
          result.kind === 'proposal'
            ? { id: newId(), role: 'bot', text: '', proposal: result.proposal }
            : { id: newId(), role: 'bot', text: result.text },
        ])
      }, 240)
    },
    [cursor, page],
  )

  const applyProposal = useCallback(
    async (message: AiMessage) => {
      if (!message.proposal) return
      await applyIntents([message.proposal.intent])
      setAiMessages((prev) =>
        prev.map((m) => (m.id === message.id ? { ...m, applied: true } : m)),
      )
      await reload()
    },
    [applyIntents, reload],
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
      if (e.key === 'Escape') {
        setPaletteOpen(false)
        setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const targetLabel = cursor?.text.slice(0, 36) || (cursor ? '空块' : null)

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
        auth={auth}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className={`shell ${sidebarOpen ? '' : 'no-sidebar'}`}>
        {sidebarOpen && (
          <Sidebar
            pages={pages}
            currentId={pageId ?? undefined}
            user={user ?? undefined}
            bridgeKind={bridge.kind}
            auth={auth}
            onSelect={selectPage}
            onReset={resetDemo}
            onOpenPalette={() => setPaletteOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {mode === 'classic' ? (
          page ? (
            <Editor
              page={page}
              blocks={blocks}
              syncToken={syncToken}
              onIntents={(intents) => {
                void applyIntents(intents)
              }}
              onRename={renamePage}
              onCursor={(id, text) => setCursor({ id, text })}
            />
          ) : (
            <EmptyState
              auth={auth}
              onOpenSettings={() => setSettingsOpen(true)}
              onCreateDemo={() => void resetDemo()}
            />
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

      {error && (
        <div className="toast" onClick={() => setError(null)}>
          {error}
          <span className="toast-close">×</span>
        </div>
      )}

      {settingsOpen && auth && (
        <Settings
          auth={auth}
          onClose={() => setSettingsOpen(false)}
          onSubmit={setToken}
          onClear={clearToken}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          pages={pages}
          onClose={() => setPaletteOpen(false)}
          onSelectPage={selectPage}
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

function EmptyState({
  auth,
  onOpenSettings,
  onCreateDemo,
}: {
  auth: AuthState | null
  onOpenSettings: () => void
  onCreateDemo: () => void
}) {
  const connected = auth?.configured
  return (
    <div className="main">
      <div className="doc">
        <h1 className="doc-title" style={{ fontSize: 28 }}>
          {connected ? '看不到任何页面' : '还没有连接工作区'}
        </h1>
        {connected ? (
          <>
            <p className="empty-lead">
              这个集成还没有被连接到任何页面。Notion 对这种情况统一返回「找不到」，
              不会告诉你是权限问题，所以列表看起来就是空的。
            </p>
            <ol className="steps">
              <li>在 Notion 里打开想用的页面</li>
              <li>
                右上角 <code>···</code> → <b>连接</b> → 选中你的集成
              </li>
              <li>回到这里点刷新</li>
            </ol>
            <div className="settings-actions">
              <button className="btn primary" onClick={() => window.location.reload()}>
                刷新
              </button>
              <button className="btn" onClick={onOpenSettings}>
                换个 token
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="empty-lead">
              现在显示的是本地演示数据之外的空白状态。连接一个 Integration Token
              就能读写你自己的 Notion 工作区。
            </p>
            <div className="settings-actions">
              <button className="btn primary" onClick={onOpenSettings}>
                连接 Notion
              </button>
              <button className="btn" onClick={onCreateDemo}>
                载入演示数据
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
