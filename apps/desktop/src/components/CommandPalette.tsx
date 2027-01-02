import { useEffect, useRef, useState } from 'react'

import type { PageMeta } from '../types'

interface Props {
  pages: PageMeta[]
  onClose: () => void
  onSelectPage: (id: string) => void
  onReset: () => void
  onAskAi: (question: string) => void
}

interface Item {
  id: string
  label: string
  hint: string
  run: () => void
}

export default function CommandPalette({
  pages,
  onClose,
  onSelectPage,
  onReset,
  onAskAi,
}: Props) {
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const q = query.trim().toLowerCase()

  const items: Item[] = [
    ...pages
      .filter((p) => !q || p.title.toLowerCase().includes(q))
      .map<Item>((p) => ({
        id: `page:${p.id}`,
        label: `${p.icon ?? '📄'} ${p.title || '无标题'}`,
        hint: '页面',
        run: () => onSelectPage(p.id),
      })),
    {
      id: 'reset',
      label: '重置演示数据',
      hint: '命令',
      run: onReset,
    },
  ]

  if (q) {
    items.unshift({
      id: 'ask',
      label: `问 AI：${query.trim()}`,
      hint: 'AI',
      run: () => onAskAi(query.trim()),
    })
  }

  const clamped = Math.min(sel, items.length - 1)

  return (
    <div className="backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          value={query}
          placeholder="搜索页面、执行命令，或者直接问 AI"
          onChange={(e) => {
            setQuery(e.target.value)
            setSel(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSel((s) => Math.min(s + 1, items.length - 1))
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSel((s) => Math.max(s - 1, 0))
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              const item = items[clamped]
              if (item) {
                item.run()
                onClose()
              }
            }
          }}
        />

        <div className="palette-list">
          {items.length === 0 && <div className="palette-empty">没有匹配项</div>}
          {items.map((item, i) => (
            <button
              key={item.id}
              className={`palette-item ${i === clamped ? 'sel' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => {
                item.run()
                onClose()
              }}
            >
              <span>{item.label}</span>
              <span className="kind">{item.hint}</span>
            </button>
          ))}
        </div>

        <div className="palette-foot">
          <span>
            <span className="kbd">↑</span> <span className="kbd">↓</span> 选择
          </span>
          <span>
            <span className="kbd">Enter</span> 执行
          </span>
          <span>
            <span className="kbd">Esc</span> 关闭
          </span>
        </div>
      </div>
    </div>
  )
}
