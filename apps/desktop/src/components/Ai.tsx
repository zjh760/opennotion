import { useState } from 'react'

import type { Proposal } from '../lib/ai'

export interface AiMessage {
  id: string
  role: 'user' | 'bot'
  text: string
  proposal?: Proposal
  applied?: boolean
}

interface Props {
  messages: AiMessage[]
  busy: boolean
  /** 当前作用对象，显示在面板顶部，避免用户不知道在改哪一块 */
  targetLabel: string | null
  onSend: (text: string) => void
  onApply: (message: AiMessage) => void
  onDismiss: (id: string) => void
}

function Thread({ messages, onApply, onDismiss }: Pick<Props, 'messages' | 'onApply' | 'onDismiss'>) {
  return (
    <>
      {messages.map((m) => (
        <div key={m.id} style={{ display: 'flex', flexDirection: 'column' }}>
          {m.role === 'user' ? (
            <div className="msg user">{m.text}</div>
          ) : m.proposal ? (
            <div className="proposal">
              <div className="proposal-head">
                <span className="badge accent">待确认</span>
                <span>{m.proposal.summary}</span>
              </div>
              <div className="proposal-body">
                <div className="delta before">{m.proposal.before || '（空）'}</div>
                <div className="delta after">{m.proposal.after || '（空）'}</div>
              </div>
              <div className="proposal-foot">
                {m.applied ? (
                  <span className="badge">已应用</span>
                ) : (
                  <>
                    <button className="btn primary" onClick={() => onApply(m)}>
                      应用
                    </button>
                    <button className="btn" onClick={() => onDismiss(m.id)}>
                      取消
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="msg bot">{m.text}</div>
          )}
        </div>
      ))}
    </>
  )
}

function Composer({ onSend, busy }: Pick<Props, 'onSend' | 'busy'>) {
  const [value, setValue] = useState('')
  const submit = () => {
    const text = value.trim()
    if (!text || busy) return
    onSend(text)
    setValue('')
  }
  return (
    <div className="ai-input">
      <textarea
        value={value}
        placeholder="说你想改什么，例如：把这段改短"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <button className="btn primary" onClick={submit} disabled={busy}>
        发送
      </button>
    </div>
  )
}

function QuickChips({ onSend }: Pick<Props, 'onSend'>) {
  const actions = ['把这段改短', '扩写这一段', '删除这一块']
  return (
    <div className="quick">
      {actions.map((a) => (
        <button key={a} className="chip" onClick={() => onSend(a)}>
          {a}
        </button>
      ))}
    </div>
  )
}

export function AiPanel({ messages, busy, targetLabel, onSend, onApply, onDismiss, onClose }: Props & { onClose: () => void }) {
  return (
    <aside className="ai">
      <div className="ai-head">
        <h2>AI</h2>
        <button className="iconbtn" onClick={onClose} title="收起">
          ×
        </button>
      </div>

      <div className="ai-log">
        <div className="ai-note">
          本地规则引擎，未接入模型。它走的是和正式链路一样的路：产出意图 → 预览 →
          你确认 → 写入。
        </div>
        <div className="ai-note" style={{ background: '#f6f6f1', borderColor: '#e6e6dd', color: '#6d6d67' }}>
          当前作用块：{targetLabel ?? '未选中（点到某个块上）'}
        </div>
        <Thread messages={messages} onApply={onApply} onDismiss={onDismiss} />
      </div>

      <div className="ai-compose">
        <QuickChips onSend={onSend} />
        <Composer onSend={onSend} busy={busy} />
      </div>
    </aside>
  )
}

function ChatComposer({ onSend, busy }: Pick<Props, 'onSend' | 'busy'>) {
  const [value, setValue] = useState('')
  const submit = () => {
    const text = value.trim()
    if (!text || busy) return
    onSend(text)
    setValue('')
  }
  return (
    <div className="chat-compose">
      <div className="chat-compose-inner">
        <textarea
          value={value}
          placeholder="把这段改短 / 扩写这一段 / 删除这一块"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <button className="btn primary" onClick={submit} disabled={busy}>
          发送
        </button>
      </div>
      <div className="palette-foot" style={{ borderTop: 'none', justifyContent: 'center' }}>
        本地规则引擎 · 未接入模型
      </div>
    </div>
  )
}

export function AiChat({ messages, busy, targetLabel, onSend, onApply, onDismiss }: Props) {
  return (
    <div className="chatwrap">
      <div className="chat">
        <div className="chat-inner">
          {messages.length === 0 && (
            <div className="chat-empty">
              <strong>用对话改文档</strong>
              AI 不会直接动你的页面。它把想做的事变成一个可预览的意图，
              <br />
              你点「应用」才真正写入。
              <br />
              <br />
              当前作用块：{targetLabel ?? '未选中'}
            </div>
          )}
          <Thread messages={messages} onApply={onApply} onDismiss={onDismiss} />
        </div>
      </div>

      <ChatComposer onSend={onSend} busy={busy} />
    </div>
  )
}
