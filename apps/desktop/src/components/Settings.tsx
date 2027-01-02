import { useState } from 'react'
import { KeyRound, Plug, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import type { AiConfigState, AuthState, TokenResult } from '../bridge'

interface Props {
  auth: AuthState
  ai: AiConfigState | null
  onClose: () => void
  onSubmit: (token: string) => Promise<TokenResult>
  onClear: () => Promise<TokenResult>
  onSaveAi: (baseUrl: string, model: string, key: string) => Promise<AiConfigState>
  onClearAi: () => Promise<AiConfigState>
}

export default function Settings({
  auth,
  ai,
  onClose,
  onSubmit,
  onClear,
  onSaveAi,
  onClearAi,
}: Props) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TokenResult | null>(null)

  const [aiBase, setAiBase] = useState(ai?.baseUrl || 'https://api.openai.com/v1')
  const [aiModel, setAiModel] = useState(ai?.model || '')
  const [aiKey, setAiKey] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiResult, setAiResult] = useState<{ ok: boolean; message: string } | null>(null)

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

  const saveAi = async () => {
    if (aiBusy) return
    setAiBusy(true)
    try {
      await onSaveAi(aiBase.trim(), aiModel.trim(), aiKey.trim())
      setAiKey('')
      setAiResult({ ok: true, message: `已保存，之后 AI 会调用 ${aiModel.trim()}` })
    } catch (e) {
      setAiResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
    }
    setAiBusy(false)
  }

  const clearAi = async () => {
    setAiBusy(true)
    await onClearAi()
    setAiKey('')
    setAiResult({ ok: true, message: '已清除，AI 回到内置规则引擎' })
    setAiBusy(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(next: boolean) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="max-h-[86vh] gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="flex items-center gap-2">
            设置
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-normal ${
                auth.configured
                  ? 'bg-sage/15 text-sage'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              {auth.configured ? `已连接 · ${auth.workspace ?? ''}` : '本地演示数据'}
            </span>
          </DialogTitle>
          <DialogDescription>
            凭证只写入系统钥匙串，前端代码拿不到它们。
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto px-5 py-4">
          {/* ---------- Notion ---------- */}
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Plug className="size-4 text-primary" />
            Notion 连接
          </h3>

          <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-sm leading-relaxed text-muted-foreground">
            <li>
              打开 <code className="font-mono text-xs">notion.so/my-integrations</code>
              ，新建集成，capabilities 勾上 Read / Update / Insert content。
            </li>
            <li>复制它的 Internal Integration Secret。</li>
            <li>
              回到 Notion 打开要用的页面 → 右上角 <code className="font-mono text-xs">···</code> →{' '}
              <b className="text-foreground">连接</b> → 选中这个集成。
              <span className="mt-1 block text-xs text-primary">
                这一步不能跳过。集成默认看不到任何页面，粘了 token 也是空列表。
              </span>
            </li>
          </ol>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              Integration Token
            </span>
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
          </label>

          {result && (
            <p
              className={`rounded-md border px-3 py-2 text-sm leading-relaxed ${
                result.ok
                  ? 'border-sage/30 bg-sage/8 text-foreground'
                  : 'border-destructive/30 bg-destructive/8 text-destructive'
              }`}
            >
              {result.message}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={submit} disabled={busy || !token.trim()}>
              {busy ? '验证中…' : '验证并连接'}
            </Button>
            {auth.configured && (
              <Button variant="outline" onClick={clear} disabled={busy}>
                断开，切回演示数据
              </Button>
            )}
          </div>

          <Separator className="my-1" />

          {/* ---------- AI ---------- */}
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="size-4 text-primary" />
            AI 接口
          </h3>

          <p className="text-sm leading-relaxed text-muted-foreground">
            按 OpenAI 兼容格式填。云端可以是 OpenAI、DeepSeek、Moonshot，
            本地可以是 Ollama、LM Studio。不填也能用，AI 会退回内置规则引擎，
            只认改短、扩写、删除三件事。
          </p>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              接口地址（Base URL）
            </span>
            <Input
              value={aiBase}
              placeholder="https://api.openai.com/v1"
              spellCheck={false}
              onChange={(e) => setAiBase(e.target.value)}
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              模型名
            </span>
            <Input
              value={aiModel}
              placeholder="gpt-4o-mini / deepseek-chat / qwen2.5"
              spellCheck={false}
              onChange={(e) => setAiModel(e.target.value)}
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <KeyRound className="size-3" />
              API 密钥
            </span>
            <Input
              type="password"
              value={aiKey}
              placeholder={ai?.configured ? '已保存，留空则不修改' : 'sk-…'}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setAiKey(e.target.value)}
            />
          </label>

          {aiResult && (
            <p
              className={`rounded-md border px-3 py-2 text-sm leading-relaxed ${
                aiResult.ok
                  ? 'border-sage/30 bg-sage/8 text-foreground'
                  : 'border-destructive/30 bg-destructive/8 text-destructive'
              }`}
            >
              {aiResult.message}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={saveAi}
              disabled={
                aiBusy ||
                !aiBase.trim() ||
                !aiModel.trim() ||
                (!aiKey.trim() && !ai?.configured)
              }
            >
              {aiBusy ? '保存中…' : '保存 AI 配置'}
            </Button>
            {ai?.configured && (
              <Button variant="outline" onClick={clearAi} disabled={aiBusy}>
                清除 AI 配置
              </Button>
            )}
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            模型只输出「改成什么」，落到哪个块、什么时候写入，仍由你点「应用」决定。
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
