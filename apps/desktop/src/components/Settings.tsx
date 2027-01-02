import { useState } from 'react'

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
      setAiResult({
        ok: false,
        message: e instanceof Error ? e.message : String(e),
      })
    }
    setAiBusy(false)
  }

  const clearAi = async () => {
    setAiBusy(true)
    await onClearAi()
    setAiKey('')
    setAiResult({ ok: true, message: '已清除，AI 回到本地规则引擎' })
    setAiBusy(false)
  }

  return (
    <div className="backdrop" onMouseDown={onClose}>
      <div
        className="palette settings"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ width: 'min(640px, 92vw)' }}
      >
        <div className="settings-head">
          <h2>设置</h2>
          <span className={`badge ${auth.configured ? 'accent' : ''}`}>
            {auth.configured ? `已连接 · ${auth.workspace ?? ''}` : '本地演示数据'}
          </span>
        </div>

        <div className="settings-body">
          {/* ---------- Notion ---------- */}
          <h3 className="settings-section">Notion 连接</h3>

          <p className="settings-lead">
            用一个 Integration Token 连上你的工作区。token 只会保存进系统钥匙串，
            之后的请求全部由本地程序发起，前端代码里不会出现它。
          </p>

          <ol className="steps">
            <li>
              打开 <code>notion.so/my-integrations</code>，新建一个集成，
              capabilities 里勾上 Read / Update / Insert content。
            </li>
            <li>复制它的 Internal Integration Secret。</li>
            <li>
              回到 Notion，打开你要用的页面 → 右上角 <code>···</code> →{' '}
              <b>连接（Connections）</b> → 选中这个集成。
              <span className="step-note">
                这一步不能跳过。集成默认看不到任何页面，粘了 token 也是空列表。
              </span>
            </li>
          </ol>

          <label className="field">
            <span>Integration Token</span>
            <input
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
            <div className={`feedback ${result.ok ? 'ok' : 'bad'}`}>{result.message}</div>
          )}

          <div className="settings-actions">
            <button className="btn primary" onClick={submit} disabled={busy || !token.trim()}>
              {busy ? '验证中…' : '验证并连接'}
            </button>
            {auth.configured && (
              <button className="btn" onClick={clear} disabled={busy}>
                断开，切回演示数据
              </button>
            )}
          </div>

          <p className="settings-foot">
            如果连接后页面还是空的：说明集成没有被连接到任何页面，Notion
            对这种情况统一返回「找不到」，不会告诉你是权限问题。
          </p>

          {/* ---------- AI ---------- */}
          <h3 className="settings-section">AI 接口</h3>

          <p className="settings-lead">
            按 OpenAI 兼容格式填。云端可以是 OpenAI、DeepSeek、Moonshot
            等，本地可以是 Ollama、LM Studio。没配置时 AI
            走内置规则引擎，只能做改短、扩写、删除三件事。
          </p>

          <label className="field">
            <span>接口地址（Base URL）</span>
            <input
              value={aiBase}
              placeholder="https://api.openai.com/v1"
              spellCheck={false}
              onChange={(e) => setAiBase(e.target.value)}
            />
          </label>

          <label className="field">
            <span>模型名</span>
            <input
              value={aiModel}
              placeholder="gpt-4o-mini / deepseek-chat / qwen2.5"
              spellCheck={false}
              onChange={(e) => setAiModel(e.target.value)}
            />
          </label>

          <label className="field">
            <span>API 密钥</span>
            <input
              type="password"
              value={aiKey}
              placeholder={ai?.configured ? '已保存，留空则不修改' : 'sk-…'}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setAiKey(e.target.value)}
            />
          </label>

          {aiResult && (
            <div className={`feedback ${aiResult.ok ? 'ok' : 'bad'}`}>{aiResult.message}</div>
          )}

          <div className="settings-actions">
            <button
              className="btn primary"
              onClick={saveAi}
              disabled={
                aiBusy ||
                !aiBase.trim() ||
                !aiModel.trim() ||
                (!aiKey.trim() && !ai?.configured)
              }
            >
              {aiBusy ? '保存中…' : '保存 AI 配置'}
            </button>
            {ai?.configured && (
              <button className="btn" onClick={clearAi} disabled={aiBusy}>
                清除 AI 配置
              </button>
            )}
            <button className="btn" onClick={onClose} disabled={busy}>
              关闭
            </button>
          </div>

          <p className="settings-foot">
            密钥同样只进系统钥匙串，前端拿不到。模型只输出「改成什么」，
            具体落到哪个块、什么时候写入，仍由你点「应用」决定。
          </p>
        </div>
      </div>
    </div>
  )
}
