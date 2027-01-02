import type { PageMeta, User } from '../types'

interface Props {
  pages: PageMeta[]
  currentId?: string
  user?: User
  bridgeKind: 'tauri' | 'mock'
  onSelect: (id: string) => void
  onReset: () => void
  onOpenPalette: () => void
}

export default function Sidebar({
  pages,
  currentId,
  user,
  bridgeKind,
  onSelect,
  onReset,
  onOpenPalette,
}: Props) {
  return (
    <aside className="sidebar">
      <div className="ws">
        <div className="ws-avatar">{user?.workspace?.slice(0, 1).toUpperCase() ?? 'O'}</div>
        <div className="ws-name">{user?.workspace ?? '本地工作区'}</div>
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
      </div>

      <div className="sidebar-foot">
        <div>
          <span className={`badge ${bridgeKind === 'tauri' ? 'accent' : ''}`}>
            {bridgeKind === 'tauri' ? 'tauri · rust core' : 'browser mock'}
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
