import { useState } from 'react'
import { Globe, Info, KeyRound, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { AiConfigState, AuthState, TokenResult } from '../bridge'

interface Props {
  auth: AuthState
  ai: AiConfigState | null
  pageCount: number
  onClose: () => void
  onSubmit: (token: string) => Promise<TokenResult>
  onClear: () => Promise<TokenResult>
  onOauthLogin: (clientId: string, clientSecret: string) => Promise<TokenResult>
  onRecheck: () => Promise<number>
  onProbe: () => Promise<string[]>
  onSaveAi: (baseUrl: string, model: string, key: string) => Promise<AiConfigState>
  onClearAi: () => Promise<AiConfigState>
}

/** 需要时才展开的说明，避免把弹窗塞满字 */
function InfoDot({ children }: { children: React.ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="查看说明"
            className="text-muted-foreground/70 transition-colors hover:text-foreground"
          />
        }
      >
        <Info className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent className="w-80 text-xs leading-relaxed">
        {children}
      </PopoverContent>
    </Popover>
  )
}

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {label}
        {hint}
      </span>
      {children}
    </label>
  )
}

export default function Settings({
  auth,
  ai,
  pageCount,
  onClose,
  onSubmit,
  onClear,
  onOauthLogin,
  onRecheck,
  onProbe,
  onSaveAi,
  onClearAi,
}: Props) {
  const [tab, setTab] = useState('notion')

  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TokenResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [probing, setProbing] = useState(false)
  const [probeLines, setProbeLines] = useState<string[] | null>(null)

  const [showOauth, setShowOauth] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [oauthBusy, setOauthBusy] = useState(false)

  const [aiBase, setAiBase] = useState(ai?.baseUrl || 'https://api.openai.com/v1')
  const [aiModel, setAiModel] = useState(ai?.model || '')
  const [aiKey, setAiKey] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiNote, setAiNote] = useState<string | null>(null)

  const submit = async () => {
    const value = token.trim()
    if (!value || busy) return
    setBusy(true)
    setResult(await onSubmit(value))
    setBusy(false)
  }

  const clear = async () => {
    setBusy(true)
    setResult(await onClear())
    setToken('')
    setBusy(false)
  }

  const recheck = async () => {
    setChecking(true)
    const n = await onRecheck()
    setResult({ ok: true, message: n > 0 ? `现在能读到 ${n} 个页面` : '还是 0 个页面' })
    setChecking(false)
  }

  const probe = async () => {
    setProbing(true)
    try {
      setProbeLines(await onProbe())
    } catch (e) {
      setProbeLines([`诊断失败：${e instanceof Error ? e.message : String(e)}`])
    }
    setProbing(false)
  }

  const startOauth = async () => {
    setOauthBusy(true)
    setResult(null)
    try {
      setResult(await onOauthLogin(clientId.trim(), clientSecret.trim()))
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
    }
    setOauthBusy(false)
  }

  const saveAi = async () => {
    if (aiBusy) return
    setAiBusy(true)
    try {
      await onSaveAi(aiBase.trim(), aiModel.trim(), aiKey.trim())
      setAiKey('')
      setAiNote(`已保存 · ${aiModel.trim()}`)
    } catch (e) {
      setAiNote(e instanceof Error ? e.message : String(e))
    }
    setAiBusy(false)
  }

  const clearAi = async () => {
    setAiBusy(true)
    await onClearAi()
    setAiKey('')
    setAiNote('已清除，回到内置规则引擎')
    setAiBusy(false)
  }

  const noPages = auth.configured && pageCount === 0

  return (
    <Dialog
      open
      onOpenChange={(next: boolean) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
        <DialogHeader className="px-5 pt-4 pb-0">
          <DialogTitle>设置</DialogTitle>
        </DialogHeader>

        <Tabs value={tab} onValueChange={setTab} className="flex flex-col">
          <div className="px-5 pt-3">
            <TabsList variant="line">
              <TabsTrigger value="notion">Notion</TabsTrigger>
              <TabsTrigger value="ai">AI</TabsTrigger>
            </TabsList>
          </div>

          {/* ---------- Notion ---------- */}
          <TabsContent value="notion" className="flex flex-col gap-4 px-5 pt-4 pb-5">
            <div className="flex items-center gap-2 text-sm">
              <span
                className={`size-1.5 rounded-full ${
                  auth.configured ? 'bg-sage' : 'bg-muted-foreground/40'
                }`}
              />
              <span className="text-foreground">
                {auth.configured
                  ? auth.workspace || '已连接'
                  : '未连接 · 正在用演示数据'}
              </span>
            </div>

            {noPages && (
              <div className="flex flex-col gap-2 rounded-lg bg-muted/60 px-3 py-2.5">
                <span className="text-sm text-foreground">
                  集成还没被连接到任何页面
                </span>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  在 Notion 打开要用的页面 → 右上角 <code className="font-mono">···</code> → 连接 → 选中你的集成。
                </span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={recheck} disabled={checking}>
                    <RefreshCw data-icon="inline-start" />
                    {checking ? '检测中…' : '重新检测'}
                  </Button>
                  <a
                    href="https://www.notion.so/my-integrations"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-muted-foreground underline-offset-3 hover:text-foreground hover:underline"
                  >
                    集成后台
                  </a>
                </div>
              </div>
            )}

            {!showOauth ? (
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setShowOauth(true)}
              >
                <Globe data-icon="inline-start" />
                用浏览器登录
              </Button>
            ) : (
              <div className="flex flex-col gap-3 rounded-lg border border-border/70 p-3">
                <Field
                  label="Client ID"
                  hint={
                    <InfoDot>
                      <ol className="flex list-decimal flex-col gap-1.5 pl-4">
                        <li>
                          打开 <span className="font-mono">app.notion.com/developers/connections</span>
                          ，新建 <span className="font-mono">Public</span> 集成
                        </li>
                        <li>
                          回调地址填{' '}
                          <span className="font-mono">http://127.0.0.1:8765/callback</span>
                          ，再加 8767、8769 两条备用
                        </li>
                        <li>复制它的 Client ID 与 Client Secret</li>
                      </ol>
                      <p className="mt-2 text-muted-foreground">
                        回调走本机回环，不经过任何服务器。授权完成后浏览器会自动切回应用。
                      </p>
                    </InfoDot>
                  }
                >
                  <Input
                    value={clientId}
                    placeholder="client_id"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setClientId(e.target.value)}
                  />
                </Field>

                <Field label="Client Secret">
                  <Input
                    type="password"
                    value={clientSecret}
                    placeholder="client_secret"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setClientSecret(e.target.value)}
                  />
                </Field>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={startOauth}
                    disabled={
                      oauthBusy || !clientId.trim() || !clientSecret.trim()
                    }
                  >
                    {oauthBusy ? '等待浏览器授权…' : '开始授权'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowOauth(false)}
                    disabled={oauthBusy}
                  >
                    取消
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <span className="h-px flex-1 bg-border" />
              <span className="text-xs text-muted-foreground">或者手填一条 token</span>
              <span className="h-px flex-1 bg-border" />
            </div>

            <Field
              label="Integration Token"
              hint={
                <InfoDot>
                  <ol className="flex list-decimal flex-col gap-1.5 pl-4">
                    <li>
                      打开 <span className="font-mono">notion.so/my-integrations</span>{' '}
                      新建集成，勾选 Read / Update / Insert content
                    </li>
                    <li>复制它的 Internal Integration Secret</li>
                    <li>
                      在要用的页面右上角 <span className="font-mono">···</span> → 连接 → 选中它
                    </li>
                  </ol>
                  <p className="mt-2 text-muted-foreground">
                    第三步不能省：集成默认看不到任何页面。
                  </p>
                </InfoDot>
              }
            >
              <Input
                type="password"
                value={token}
                placeholder="secret_…"
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void submit()
                  }
                }}
              />
            </Field>

            {result && (
              <p
                className={`text-xs leading-relaxed ${
                  result.ok ? 'text-muted-foreground' : 'text-destructive'
                }`}
              >
                {result.message}
              </p>
            )}

            <div className="flex items-center gap-2">
              <Button size="sm" onClick={submit} disabled={busy || !token.trim()}>
                {busy ? '验证中…' : auth.configured ? '换一条 token' : '连接'}
              </Button>
              {auth.configured && (
                <Button size="sm" variant="ghost" onClick={clear} disabled={busy}>
                  {auth.source === 'oauth' ? '退出授权' : '断开'}
                </Button>
              )}
              {auth.configured && (
                <Button size="sm" variant="ghost" onClick={probe} disabled={probing}>
                  {probing ? '诊断中…' : '诊断'}
                </Button>
              )}
            </div>

            {probeLines && (
              <pre className="max-h-56 overflow-auto rounded-lg bg-muted/60 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                {probeLines.join('\n')}
              </pre>
            )}
          </TabsContent>

          {/* ---------- AI ---------- */}
          <TabsContent value="ai" className="flex flex-col gap-4 px-5 pt-4 pb-5">
            <div className="flex items-center gap-2 text-sm">
              <span
                className={`size-1.5 rounded-full ${
                  ai?.configured ? 'bg-sage' : 'bg-muted-foreground/40'
                }`}
              />
              <span className="text-foreground">
                {ai?.configured ? ai.model : '未配置 · 使用内置规则引擎'}
              </span>
            </div>

            <Field
              label="接口地址"
              hint={
                <InfoDot>
                  <p>
                    按 OpenAI 兼容格式填。OpenAI、DeepSeek、Moonshot、Ollama、LM Studio
                    都可以用。
                  </p>
                  <p className="mt-2 text-muted-foreground">
                    不填也能用，AI 会退回内置规则引擎，只认改短、扩写、删除。
                  </p>
                </InfoDot>
              }
            >
              <Input
                value={aiBase}
                placeholder="https://api.openai.com/v1"
                spellCheck={false}
                onChange={(e) => setAiBase(e.target.value)}
              />
            </Field>

            <Field label="模型">
              <Input
                value={aiModel}
                placeholder="gpt-4o-mini / deepseek-chat"
                spellCheck={false}
                onChange={(e) => setAiModel(e.target.value)}
              />
            </Field>

            <Field label="API 密钥">
              <Input
                type="password"
                value={aiKey}
                placeholder={ai?.configured ? '已保存，留空不改' : 'sk-…'}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setAiKey(e.target.value)}
              />
            </Field>

            {aiNote && (
              <p className="text-xs leading-relaxed text-muted-foreground">{aiNote}</p>
            )}

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={saveAi}
                disabled={
                  aiBusy ||
                  !aiBase.trim() ||
                  !aiModel.trim() ||
                  (!aiKey.trim() && !ai?.configured)
                }
              >
                {aiBusy ? '保存中…' : '保存'}
              </Button>
              {ai?.configured && (
                <Button size="sm" variant="ghost" onClick={clearAi} disabled={aiBusy}>
                  清除
                </Button>
              )}
            </div>

            <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <KeyRound className="mt-0.5 size-3 shrink-0" />
              密钥只进系统钥匙串。模型只产出提案，落到哪个块由你点「应用」决定。
            </p>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
