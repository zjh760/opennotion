import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, Check, Sparkles, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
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
  /** 当前用的是模型还是内置规则引擎 */
  engine: string
  onSend: (text: string) => void
  onApply: (message: AiMessage) => void
  onDismiss: (id: string) => void
}

function Thread({
  messages,
  onApply,
  onDismiss,
}: Pick<Props, 'messages' | 'onApply' | 'onDismiss'>) {
  return (
    <div className="flex flex-col gap-3">
      <AnimatePresence initial={false}>
        {messages.map((m) => (
          <motion.div
            key={m.id}
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          >
            {m.role === 'user' ? (
              <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-foreground px-3 py-2 text-sm text-background">
                {m.text}
              </div>
            ) : m.proposal ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
                  <Badge variant={m.applied ? 'secondary' : 'default'}>
                    {m.applied ? '已应用' : '待确认'}
                  </Badge>
                  <span className="truncate text-sm font-medium text-foreground">
                    {m.proposal.summary}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5 p-3">
                  <div className="rounded-md border border-destructive/20 bg-destructive/6 px-2.5 py-2 text-sm leading-relaxed text-muted-foreground line-through decoration-destructive/40">
                    {m.proposal.before || '（空）'}
                  </div>
                  <div className="flex justify-center text-muted-foreground">
                    <ArrowRight className="size-3.5 rotate-90" />
                  </div>
                  <div className="rounded-md border border-sage/30 bg-sage/8 px-2.5 py-2 text-sm leading-relaxed text-foreground">
                    {m.proposal.after || '（空）'}
                  </div>
                </div>

                {!m.applied && (
                  <div className="flex items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2">
                    <Button size="sm" onClick={() => onApply(m)}>
                      <Check data-icon="inline-start" />
                      应用
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onDismiss(m.id)}>
                      取消
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="w-fit max-w-[90%] rounded-2xl rounded-bl-sm border border-border bg-card px-3 py-2 text-sm leading-relaxed text-foreground">
                {m.text}
              </div>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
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
    <div className="flex flex-col gap-2">
      <Textarea
        value={value}
        rows={2}
        placeholder="说你想改什么，例如：把这段改短"
        className="resize-none"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <Button size="sm" onClick={submit} disabled={busy} className="self-end">
        {busy ? '思考中…' : '发送'}
      </Button>
    </div>
  )
}

function QuickChips({ onSend }: Pick<Props, 'onSend'>) {
  const actions = ['把这段改短', '扩写这一段', '删除这一块']
  return (
    <div className="flex flex-wrap gap-1.5">
      {actions.map((a) => (
        <button
          key={a}
          onClick={() => onSend(a)}
          className="rounded-full border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
        >
          {a}
        </button>
      ))}
    </div>
  )
}

export function AiPanel({
  messages,
  busy,
  targetLabel,
  engine,
  onSend,
  onApply,
  onDismiss,
  onClose,
}: Props & { onClose: () => void }) {
  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-border bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" />
          <h2 className="text-sm font-medium text-foreground">AI</h2>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="收起 AI 面板"
        >
          <X />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <div className="rounded-md border border-border/70 bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          {engine}。它走的是和正式链路一样的路：产出意图 → 预览 → 你确认 → 写入。
        </div>
        <div className="rounded-md border border-border/70 bg-card px-3 py-2 text-xs text-muted-foreground">
          当前作用块：
          <span className="text-foreground">
            {targetLabel ?? '未选中（点到某个块上）'}
          </span>
        </div>
        <Thread messages={messages} onApply={onApply} onDismiss={onDismiss} />
      </div>

      <div className="flex flex-col gap-2 border-t border-border p-3">
        <QuickChips onSend={onSend} />
        <Composer onSend={onSend} busy={busy} />
      </div>
    </aside>
  )
}

export function AiChat({
  messages,
  busy,
  targetLabel,
  engine,
  onSend,
  onApply,
  onDismiss,
}: Props) {
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-12 pb-6">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          {messages.length === 0 && (
            <div className="animate-rise flex flex-col items-center gap-3 py-16 text-center">
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Sparkles className="size-5" />
              </span>
              <strong className="font-heading text-lg font-semibold text-foreground">
                用对话改文档
              </strong>
              <p className="max-w-md font-serif text-sm leading-relaxed text-muted-foreground">
                AI 不会直接动你的页面。它把想做的事变成一个可预览的意图，
                你点「应用」才真正写入。
              </p>
              <span className="text-xs text-muted-foreground">
                当前作用块：{targetLabel ?? '未选中'} · {engine}
              </span>
            </div>
          )}
          <Thread messages={messages} onApply={onApply} onDismiss={onDismiss} />
        </div>
      </div>

      <div className="border-t border-border bg-background px-6 py-4">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-2">
          <QuickChips onSend={onSend} />
          <Composer onSend={onSend} busy={busy} />
        </div>
      </div>
    </div>
  )
}
