import { useEffect, useState } from 'react'
import type { Category, CategoryId, VaultItem } from '@shared/types'

export type CardAction =
  | { type: 'open' }
  | { type: 'restoreOriginal' }
  | { type: 'restoreCopy' }
  | { type: 'restoreNewLocation' }
  | { type: 'changeCategory'; categoryId: CategoryId }
  | { type: 'showCategory' }
  | { type: 'reveal' }
  | { type: 'trash' }

interface Props {
  x: number
  y: number
  item: VaultItem
  categories: Category[]
  onAction: (action: CardAction) => void
  onClose: () => void
}

const MENU_WIDTH = 228
const MENU_HEIGHT_ESTIMATE = 420

export default function ContextMenu({ x, y, item, categories, onAction, onClose }: Props): JSX.Element {
  const [submenuOpen, setSubmenuOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const left = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 12))
  const top = Math.max(8, Math.min(y, window.innerHeight - MENU_HEIGHT_ESTIMATE))

  const fire = (action: CardAction): void => {
    onAction(action)
    onClose()
  }

  return (
    <div
      className="ctx-backdrop"
      onMouseDown={onClose}
      onContextMenu={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div
        className="context-menu glass"
        style={{ left, top, width: MENU_WIDTH }}
        onMouseDown={(e) => e.stopPropagation()}
        role="menu"
        data-testid="context-menu"
      >
        <div className="ctx-title" title={item.displayName}>
          {item.displayName}
        </div>
        <button type="button" className="ctx-item" role="menuitem" onClick={() => fire({ type: 'open' })}>
          <span className="ctx-icon">↗</span> 打开
        </button>
        <div className="ctx-divider" />
        <button type="button" className="ctx-item" role="menuitem" onClick={() => fire({ type: 'restoreOriginal' })}>
          <span className="ctx-icon">↩</span> 恢复到原位置
        </button>
        <button type="button" className="ctx-item" role="menuitem" onClick={() => fire({ type: 'restoreCopy' })}>
          <span className="ctx-icon">⧉</span> 恢复为副本
        </button>
        <button type="button" className="ctx-item" role="menuitem" onClick={() => fire({ type: 'restoreNewLocation' })}>
          <span className="ctx-icon">📂</span> 恢复到新位置…
        </button>
        <div className="ctx-divider" />
        <button
          type="button"
          className="ctx-item ctx-parent"
          role="menuitem"
          aria-expanded={submenuOpen}
          onClick={() => setSubmenuOpen((v) => !v)}
        >
          <span className="ctx-icon">🏷</span> 移动到分类
          <span className={`ctx-arrow${submenuOpen ? ' open' : ''}`}>▸</span>
        </button>
        {submenuOpen && (
          <div className="ctx-submenu">
            {categories.map((cat) => {
              const current = cat.id === item.categoryId
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`ctx-item ctx-cat${current ? ' current' : ''}`}
                  role="menuitem"
                  disabled={current}
                  onClick={() => fire({ type: 'changeCategory', categoryId: cat.id })}
                >
                  <span className="ctx-icon">{cat.icon}</span> {cat.name}
                  {current && <span className="ctx-check">当前</span>}
                </button>
              )
            })}
          </div>
        )}
        <button type="button" className="ctx-item" role="menuitem" onClick={() => fire({ type: 'showCategory' })}>
          <span className="ctx-icon">🪐</span> 显示所在分类
        </button>
        <button type="button" className="ctx-item" role="menuitem" onClick={() => fire({ type: 'reveal' })}>
          <span className="ctx-icon">📍</span> 在文件夹中显示
        </button>
        <div className="ctx-divider" />
        <button type="button" className="ctx-item danger" role="menuitem" onClick={() => fire({ type: 'trash' })}>
          <span className="ctx-icon">🗑</span> 移入废纸篓…
        </button>
      </div>
    </div>
  )
}
