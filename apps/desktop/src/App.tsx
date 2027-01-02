import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { FileText, Plug, RefreshCw, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createBridge, type AiConfigState, type AuthState } from './bridge'
import { AiChat, AiPanel, type AiMessage } from './components/Ai'
import CommandPalette from './components/CommandPalette'
import Editor from './components/Editor'
import InkField from './components/InkField'
import Onboarding from './components/Onboarding'
import Settings from './components/Settings'
import Sidebar from './components/Sidebar'
import TopBar, { type Mode } from './components/TopBar'
import { propose } from './lib/ai'
import { textRich } from './lib/blocks'
import { newId } from './lib/id'
import type { Block, Intent, PageMeta, User } from './types'

const ONBOARD_KEY = 'opennotion.onboarded.v1'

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
  const [aiConfig, setAiConfig] = useState<AiConfigState | null>(null)
  const [pending, setPending] = useState(0)
  const [recent, setRecent] = useState(0)

  const [onboarded, setOnboarded] = useState(
    () => localStorage.getItem(ONBOARD_KEY) === '1',
  )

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
      try {
        // OAuth 的 access token 会过期，先静默续期再读状态，免得一开局就报未授权
        await bridge.oauthEnsureFresh().catch(() => false)
        setAuth(await bridge.authState())
        setAiConfig(await bridge.aiState())
        const ps = await bridge.listPages()
        setPages(ps)
        setUser(await bridge.me().catch(() => null))
        if (ps[0]) setPageId(ps[0].id)
      } catch (e) {
        // 不吞异常：拉不到列表和「确实没有页面」必须能区分开
        toast.error(
          `读取页面列表失败：${e instanceof Error ? e.message : String(e)}`,
        )
      }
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
        toast.error(`读取页面失败：${e instanceof Error ? e.message : String(e)}`)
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
        toast.error(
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
      if (!result.ok) return result

      setAuth(await bridge.authState())
      try {
        const ps = await bridge.listPages()
        setPages(ps)
        setPageId(ps[0]?.id ?? null)
        setPage(null)
        setBlocks([])
        // 「连上了但读不到页面」由设置页的专门提示负责，这里只给一句结果
        return {
          ...result,
          message:
            ps.length === 0
              ? '已连接，但检索到 0 个页面'
              : `已连接 · ${ps.length} 个页面`,
        }
      } catch (e) {
        return {
          ...result,
          ok: false,
          message: `读取页面列表失败：${
            e instanceof Error ? e.message : String(e)
          }`,
        }
      }
    },
    [bridge],
  )

  const recheck = useCallback(async () => {
    const ps = await bridge.listPages()
    setPages(ps)
    setPageId(ps[0]?.id ?? null)
    return ps.length
  }, [bridge])

  const clearToken = useCallback(async () => {
    // OAuth 授权和手填 token 是两条独立的凭证，断开时要清对应的那条
    const current = await bridge.authState()
    const result =
      current.source === 'oauth'
        ? await bridge.oauthLogout()
        : await bridge.clearToken()
    setAuth(await bridge.authState())
    const ps = await bridge.listPages()
    setPages(ps)
    setPageId(ps[0]?.id ?? null)
    return result
  }, [bridge])

  const oauthLogin = useCallback(
    async (clientId: string, clientSecret: string) => {
      const result = await bridge.oauthLogin(clientId, clientSecret)
      if (result.ok) {
        setAuth(await bridge.authState())
        const ps = await bridge.listPages()
        setPages(ps)
        setPageId(ps[0]?.id ?? null)
        setUser(await bridge.me().catch(() => null))
      }
      return result
    },
    [bridge],
  )

  // ---------- AI ----------

  const sendAi = useCallback(
    async (text: string) => {
      if (!page) return
      setAiMessages((prev) => [...prev, { id: newId(), role: 'user', text }])
      setAiBusy(true)

      const push = (m: Omit<AiMessage, 'id'>) =>
        setAiMessages((prev) => [...prev, { id: newId(), ...m }])

      try {
        // 配了接口就交给模型；没配就退回内置规则引擎，行为一致，只是能力有限
        if (aiConfig?.configured && cursor) {
          const reply = await bridge.aiPropose(text, cursor.text)
          setAiBusy(false)

          if (
            reply.action === 'none' ||
            (reply.action === 'replace' && !reply.text.trim())
          ) {
            push({ role: 'bot', text: reply.summary || '模型没有给出可执行的修改' })
            return
          }

          push({
            role: 'bot',
            text: '',
            proposal: {
              id: newId(),
              summary: reply.summary || 'AI 修改',
              before: cursor.text,
              after: reply.action === 'delete' ? '（该块将被移除）' : reply.text,
              intent:
                reply.action === 'delete'
                  ? { op: 'delete_blocks', ids: [cursor.id] }
                  : {
                      op: 'update_block',
                      id: cursor.id,
                      patch: { text: textRich(reply.text) },
                    },
            },
          })
          return
        }

        const result = propose(text, { pageTitle: page.title, target: cursor })
        window.setTimeout(() => {
          setAiBusy(false)
          push(
            result.kind === 'proposal'
              ? { role: 'bot', text: '', proposal: result.proposal }
              : { role: 'bot', text: result.text },
          )
        }, 240)
      } catch (e) {
        setAiBusy(false)
        push({
          role: 'bot',
          text: `AI 调用失败：${e instanceof Error ? e.message : String(e)}`,
        })
      }
    },
    [aiConfig, bridge, cursor, page],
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
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const finishOnboarding = useCallback(() => {
    localStorage.setItem(ONBOARD_KEY, '1')
    setOnboarded(true)
  }, [])

  const targetLabel = cursor?.text.slice(0, 36) || (cursor ? '空块' : null)
  const engine = aiConfig?.configured
    ? `模型 · ${aiConfig.model}`
    : '内置规则引擎，未接入模型'

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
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

        <div className="flex min-h-0 flex-1">
          <AnimatePresence initial={false}>
            {sidebarOpen && (
              <motion.div
                key="sidebar"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 250, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden"
              >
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
              </motion.div>
            )}
          </AnimatePresence>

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
              engine={engine}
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
              engine={engine}
              onSend={sendAi}
              onApply={applyProposal}
              onDismiss={dismissProposal}
              onClose={() => setAiOpen(false)}
            />
          )}
        </div>

        {settingsOpen && auth && (
          <Settings
            auth={auth}
            ai={aiConfig}
            pageCount={pages.length}
            onClose={() => setSettingsOpen(false)}
            onSubmit={setToken}
            onClear={clearToken}
            onOauthLogin={oauthLogin}
            onRecheck={recheck}
            onProbe={() => bridge.probe()}
            onSaveAi={async (baseUrl, model, key) => {
              const state = await bridge.setAiConfig(baseUrl, model, key)
              setAiConfig(state)
              return state
            }}
            onClearAi={async () => {
              const state = await bridge.clearAiConfig()
              setAiConfig(state)
              return state
            }}
          />
        )}

        <CommandPalette
          open={paletteOpen}
          pages={pages}
          onOpenChange={setPaletteOpen}
          onSelectPage={selectPage}
          onReset={() => {
            void resetDemo()
          }}
          onAskAi={(question) => {
            setMode('ai')
            void sendAi(question)
          }}
        />

        <AnimatePresence>
          {!onboarded && (
            <Onboarding
              onDone={finishOnboarding}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          )}
        </AnimatePresence>

        <Toaster position="bottom-right" />
      </div>
    </TooltipProvider>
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
    <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-background">
      <InkField
        seed={404}
        className="pointer-events-none absolute inset-0 size-full opacity-35"
      />
      <div className="animate-rise relative mx-auto flex w-full max-w-xl flex-col gap-5 px-10 pt-24">
        <span className="flex size-11 items-center justify-center rounded-xl bg-primary/12 text-primary">
          {connected ? <FileText className="size-5" /> : <Plug className="size-5" />}
        </span>

        <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
          {connected ? '看不到任何页面' : '还没有连接工作区'}
        </h1>

        {connected ? (
          <>
            <p className="font-serif text-sm leading-relaxed text-muted-foreground">
              这个集成还没有被连接到任何页面。Notion 对这种情况统一返回「找不到」，
              不会告诉你是权限问题，所以列表看起来就是空的。
            </p>
            <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-sm leading-relaxed text-muted-foreground">
              <li>在 Notion 里打开想用的页面</li>
              <li>
                右上角 <code className="font-mono text-xs">···</code> →{' '}
                <b className="text-foreground">连接</b> → 选中你的集成
              </li>
              <li>回到这里点刷新</li>
            </ol>
            <div className="flex items-center gap-2">
              <Button onClick={() => window.location.reload()}>
                <RefreshCw data-icon="inline-start" />
                刷新
              </Button>
              <Button variant="outline" onClick={onOpenSettings}>
                换个 token
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="font-serif text-sm leading-relaxed text-muted-foreground">
              现在显示的是本地演示数据之外的空白状态。连接一个 Integration Token
              就能读写你自己的 Notion 工作区。
            </p>
            <div className="flex items-center gap-2">
              <Button onClick={onOpenSettings}>
                <Plug data-icon="inline-start" />
                连接 Notion
              </Button>
              <Button variant="outline" onClick={onCreateDemo}>
                <Sparkles data-icon="inline-start" />
                载入演示数据
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
