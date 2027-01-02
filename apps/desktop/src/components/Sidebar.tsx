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
  return (
    <aside className="sidebar">
      <div className="ws">
        <div className="ws-avatar">
          {(auth?.workspace ?? user?.workspace ?? 'O').slice(0, 1).toUpperCase()}
        </div>
        <div className="ws-name">
          {auth?.configured
            ? auth.workspace ?? '已连接'
            : user?.workspace ?? '本地演示'}
        </div>
      </div>

      <div className="page-list">
        {pages.map((p) => (
          <button
            key={p.id}
            className={`page-item ${p.id === currentId ? 'on' : ''}`}
            onClick={() => onSelect(p.id)}
          >
            <span>{p.icon ?? '📄'}</span>
            <span className="page-title">{p.title || '无标题'}</span>
          </button>
        ))}
        {pages.length === 0 && (
          <div className="page-empty">
            没有可见页面
            <br />
            <button className="linkbtn" onClick={onOpenSettings}>
              检查连接
            </button>
          </div>
        )}
      </div>

      <div className="sidebar-foot">
        <div>
          <span className={`badge ${bridgeKind === 'tauri' ? 'accent' : ''}`}>
            {bridgeKind === 'tauri'
              ? auth?.configured
                ? 'rest api'
                : 'tauri · mock'
              : 'browser mock'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="iconbtn" style={{ height: 20, padding: 0 }} onClick={onOpenPalette}>
            搜索 <span className="kbd">⌘K</span>
          </button>
          <button className="iconbtn" style={{ height: 20, padding: 0 }} onClick={onReset}>
            重置演示
          </button>
        </div>
      </div>
    </aside>
  )
}
