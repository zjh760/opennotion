import { useState } from 'react'

import type { AuthState, TokenResult } from '../bridge'

interface Props {
  auth: AuthState
  onClose: () => void
  onSubmit: (token: string) => Promise<TokenResult>
  onClear: () => Promise<TokenResult>
}

export default function Settings({ auth, onClose, onSubmit, onClear }: Props) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TokenResult | null>(null)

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

  return (
    <div className="backdrop" onMouseDown={onClose}>
      <div
        className="palette settings"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ width: 'min(640px, 92vw)' }}
      >
        <div className="settings-head">
          <h2>连接到 Notion</h2>
          <span className={`badge ${auth.configured ? 'accent' : ''}`}>
            {auth.configured ? `已连接 · ${auth.workspace ?? ''}` : '本地演示数据'}
          </span>
        </div>

        <div className="settings-body">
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
            <button className="btn" onClick={onClose} disabled={busy}>
              关闭
            </button>
          </div>

          <p className="settings-foot">
            如果连接后页面还是空的：说明集成没有被连接到任何页面，Notion
            对这种情况统一返回「找不到」，不会告诉你是权限问题。
          </p>
        </div>
      </div>
    </div>
  )
}
