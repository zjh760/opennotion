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

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className={`iconbtn ${sidebarOpen ? 'on' : ''}`}
          onClick={onToggleSidebar}
          title="切换侧栏"
        >
          ☰
        </button>
        <div className="crumb">
          <span>{page?.icon ?? '📄'}</span>
          <span className="crumb-title">{page?.title ?? '未选择页面'}</span>
        </div>
      </div>

      <div className="topbar-right">
        <button
          className={`iconbtn ${connected ? 'on' : ''}`}
          onClick={onOpenSettings}
          title={connected ? `已连接 ${auth?.workspace ?? ''}` : '连接 Notion'}
        >
          {connected ? `● ${auth?.workspace ?? '已连接'}` : '连接 Notion'}
        </button>

        <span
          className="sync"
          data-state={pending > 0 ? 'pending' : recent > 0 ? 'done' : 'idle'}
          title="待提交的意图数量"
        >
          <span className={`sync-dot ${pending > 0 ? 'pending' : ''}`} />
          {pending > 0
            ? `${pending} 项待同步`
            : recent > 0
              ? `已写入 ${recent} 项`
              : '已同步'}
        </span>

        <div className="modeswitch">
          <button
            className={mode === 'classic' ? 'on' : ''}
            onClick={() => onMode('classic')}
          >
            经典
          </button>
          <button className={mode === 'ai' ? 'on' : ''} onClick={() => onMode('ai')}>
            AI
          </button>
        </div>

        {mode === 'classic' && (
          <button
            className={`iconbtn ${aiOpen ? 'on' : ''}`}
            onClick={onToggleAi}
            title="AI 面板"
          >
            ✦ AI
          </button>
        )}
      </div>
    </header>
  )
}
