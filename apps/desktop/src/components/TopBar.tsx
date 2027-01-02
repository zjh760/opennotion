import { FileText, PanelLeft, Plug, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { AuthState } from '../bridge'
import type { PageMeta } from '../types'

export type Mode = 'classic' | 'ai'

interface Props {
  page?: PageMeta
  mode: Mode
  onMode: (mode: Mode) => void
  pending: number
  /** 刚写入完成的意图数，用于给一个短暂回执 */
  recent: number
  sidebarOpen: boolean
  onToggleSidebar: () => void
  aiOpen: boolean
  onToggleAi: () => void
  auth: AuthState | null
  onOpenSettings: () => void
}

export default function TopBar({
  page,
  mode,
  onMode,
  pending,
  recent,
  sidebarOpen,
  onToggleSidebar,
  aiOpen,
  onToggleAi,
  auth,
  onOpenSettings,
}: Props) {
  const connected = auth?.configured ?? false
  const state = pending > 0 ? 'pending' : recent > 0 ? 'done' : 'idle'
  const label =
    pending > 0
      ? `${pending} 项待同步`
      : recent > 0
        ? `已写入 ${recent} 项`
        : '已同步'

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/85 px-3 backdrop-blur-xs">
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-pressed={sidebarOpen}
                onClick={onToggleSidebar}
              />
            }
          >
            <PanelLeft />
          </TooltipTrigger>
          <TooltipContent>切换侧栏</TooltipContent>
        </Tooltip>

        <div className="flex min-w-0 items-center gap-2 text-sm">
          {page?.icon ? (
            <span className="shrink-0">{page.icon}</span>
          ) : (
            <FileText className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-medium text-foreground">
            {page?.title || '未选择页面'}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant={connected ? 'ghost' : 'outline'}
          size="sm"
          onClick={onOpenSettings}
          className="gap-1.5"
        >
          {connected ? (
            <span className="size-1.5 rounded-full bg-sage" />
          ) : (
            <Plug data-icon="inline-start" />
          )}
          {connected ? auth?.workspace || '已连接' : '连接 Notion'}
        </Button>

        <span
          data-state={state}
          title="待提交的意图数量"
          className="flex items-center gap-1.5 rounded-full border border-border/80 bg-card px-2.5 py-1 text-xs text-muted-foreground transition-colors data-[state=done]:border-primary/40 data-[state=done]:text-foreground"
        >
          <span
            className={`size-1.5 rounded-full ${
              state === 'pending'
                ? 'animate-breathe bg-primary'
                : state === 'done'
                  ? 'bg-primary'
                  : 'bg-sage'
            }`}
          />
          {label}
        </span>

        <ToggleGroup
          value={[mode]}
          onValueChange={(v: string[]) => {
            const next = v[0]
            if (next) onMode(next as Mode)
          }}
          variant="outline"
          size="sm"
          spacing={0}
          aria-label="界面模式"
        >
          <ToggleGroupItem value="classic">经典</ToggleGroupItem>
          <ToggleGroupItem value="ai">AI</ToggleGroupItem>
        </ToggleGroup>

        {mode === 'classic' && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-pressed={aiOpen}
                  onClick={onToggleAi}
                />
              }
            >
              <Sparkles />
            </TooltipTrigger>
            <TooltipContent>AI 面板</TooltipContent>
          </Tooltip>
        )}
      </div>
    </header>
  )
}
