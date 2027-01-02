import { FileText, RotateCcw, Search, Settings2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import type { AuthState } from '../bridge'
import type { PageMeta, User } from '../types'

interface Props {
  pages: PageMeta[]
  currentId?: string
  user?: User
  bridgeKind: 'tauri' | 'mock'
  auth: AuthState | null
  onSelect: (id: string) => void
  onReset: () => void
  onOpenPalette: () => void
  onOpenSettings: () => void
}

export default function Sidebar({
  pages,
  currentId,
  user,
  bridgeKind,
  auth,
  onSelect,
  onReset,
  onOpenPalette,
  onOpenSettings,
}: Props) {
  const workspace = auth?.configured
    ? auth.workspace || '已连接'
    : user?.workspace || '本地演示'

  return (
    <aside className="flex w-[250px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex items-center gap-2.5 px-3 py-3">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-foreground text-xs font-semibold text-background">
          {workspace.slice(0, 1).toUpperCase()}
        </div>
        <span className="truncate text-sm font-medium text-sidebar-foreground">
          {workspace}
        </span>
      </div>

      <div className="px-2 pb-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenPalette}
          className="w-full justify-between text-muted-foreground"
        >
          <span className="flex items-center gap-2">
            <Search data-icon="inline-start" />
            搜索
          </span>
          <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ⌘K
          </kbd>
        </Button>
      </div>

      <Separator className="mx-2 w-auto" />

      <nav className="stagger flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
        {pages.map((p, i) => {
          const active = p.id === currentId
          return (
            <button
              key={p.id}
              style={{ ['--i' as string]: i }}
              onClick={() => onSelect(p.id)}
              aria-current={active ? 'page' : undefined}
              className={`group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                active
                  ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                  : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
              }`}
            >
              {p.icon ? (
                <span className="shrink-0 text-sm leading-none">{p.icon}</span>
              ) : (
                <FileText className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
              )}
              <span className="truncate">{p.title || '无标题'}</span>
            </button>
          )
        })}

        {pages.length === 0 && (
          <div className="flex flex-col items-start gap-2 px-2 py-6 text-sm text-muted-foreground">
            <span>没有可见页面</span>
            <Button variant="link" size="sm" onClick={onOpenSettings} className="px-0">
              <Settings2 data-icon="inline-start" />
              检查连接
            </Button>
          </div>
        )}
      </nav>

      <div className="flex items-center justify-between gap-2 border-t border-sidebar-border px-3 py-2">
        <Badge variant={bridgeKind === 'tauri' ? 'secondary' : 'outline'}>
          {bridgeKind === 'tauri'
            ? auth?.configured
              ? 'rest api'
              : 'tauri · mock'
            : 'browser mock'}
        </Badge>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onReset}
          title="重置演示数据"
          aria-label="重置演示数据"
        >
          <RotateCcw />
        </Button>
      </div>
    </aside>
  )
}
