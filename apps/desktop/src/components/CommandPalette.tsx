import { useState } from 'react'
import { FileText, RotateCcw, Sparkles } from 'lucide-react'

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import type { PageMeta } from '../types'

interface Props {
  open: boolean
  pages: PageMeta[]
  onOpenChange: (open: boolean) => void
  onSelectPage: (id: string) => void
  onReset: () => void
  onAskAi: (question: string) => void
}

export default function CommandPalette({
  open,
  pages,
  onOpenChange,
  onSelectPage,
  onReset,
  onAskAi,
}: Props) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const hits = q
    ? pages.filter((p) => (p.title || '无标题').toLowerCase().includes(q))
    : pages

  const close = () => {
    setQuery('')
    onOpenChange(false)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) setQuery('')
        onOpenChange(next)
      }}
      title="命令面板"
      description="搜索页面、执行命令，或者直接问 AI"
      className="sm:max-w-lg"
    >
      <Command shouldFilter={false}>
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder="搜索页面、执行命令，或者直接问 AI"
        />
        <CommandList>
          <CommandEmpty>没有匹配项</CommandEmpty>

          {q && (
            <CommandGroup heading="AI">
              <CommandItem
                value={`ask:${q}`}
                onSelect={() => {
                  onAskAi(query.trim())
                  close()
                }}
              >
                <Sparkles className="text-primary" />
                问 AI：{query.trim()}
              </CommandItem>
            </CommandGroup>
          )}

          {hits.length > 0 && (
            <CommandGroup heading="页面">
              {hits.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`page:${p.id}`}
                  onSelect={() => {
                    onSelectPage(p.id)
                    close()
                  }}
                >
                  {p.icon ? (
                    <span className="text-sm leading-none">{p.icon}</span>
                  ) : (
                    <FileText className="text-muted-foreground" />
                  )}
                  {p.title || '无标题'}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          <CommandSeparator />

          <CommandGroup heading="命令">
            <CommandItem
              value="reset"
              onSelect={() => {
                onReset()
                close()
              }}
            >
              <RotateCcw className="text-muted-foreground" />
              重置演示数据
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
