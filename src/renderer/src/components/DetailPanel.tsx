import { useEffect, useState } from 'react'
import { categoryName } from '@shared/categories'
import type { Category, CategoryId, VaultItem } from '@shared/types'
import { formatBytes, formatDateTime, itemTypeLabel, shortHash } from '../lib/format'
import TypeIcon from './TypeIcon'

interface Props {
  item: VaultItem
  categories: Category[]
  busy: boolean
  onClose: () => void
  onOpen: () => void
  onRestoreOriginal: () => void
  onReveal: () => void
  onChangeCategory: (categoryId: CategoryId) => void
  onUpdateTags: (tags: string[]) => void
}

export default function DetailPanel({
  item,
  categories,
  busy,
  onClose,
  onOpen,
  onRestoreOriginal,
  onReveal,
  onChangeCategory,
  onUpdateTags
}: Props): JSX.Element {
  const [tagInput, setTagInput] = useState('')

  useEffect(() => {
    setTagInput('')
  }, [item.id])

  const addTag = (): void => {
    const value = tagInput.trim().replace(/^#/, '')
    if (!value) return
    if (item.tags.includes(value)) {
      setTagInput('')
      return
    }
    onUpdateTags([...item.tags, value])
    setTagInput('')
  }

  return (
    <aside className="detail-panel glass" data-testid="detail-panel" aria-label="文件详情">
      <div className="detail-head">
        <div className="detail-title-wrap">
          <span className="detail-emoji" aria-hidden="true">
            <TypeIcon categoryId={item.categoryId} size={42} />
          </span>
          <div className="detail-title-text">
            <div className="detail-name" title={item.displayName}>
              {item.displayName}
            </div>
            <div className="detail-sub">
              {itemTypeLabel(item)} · {formatBytes(item.sizeBytes)}
            </div>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭详情" title="关闭">
          ✕
        </button>
      </div>

      {item.status === 'needs_recovery' && (
        <div className="detail-warning">该文件的事务尚未完成，请重启应用完成恢复后再操作。</div>
      )}

      <div className="detail-actions">
        <button type="button" className="btn btn-primary" onClick={onOpen} data-testid="detail-open">
          打开文件
        </button>
        <button type="button" className="btn" onClick={onRestoreOriginal} disabled={busy} data-testid="detail-restore">
          恢复原位置
        </button>
        <button type="button" className="btn btn-ghost" onClick={onReveal}>
          {window.blackHole ? '在文件夹中显示' : '显示位置'}
        </button>
      </div>

      <section className="detail-section">
        <div className="detail-label">分类</div>
        <select
          className="detail-select"
          value={item.categoryId}
          onChange={(e) => onChangeCategory(e.target.value as CategoryId)}
          disabled={busy}
          aria-label="移动到分类"
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.icon} {c.name}
            </option>
          ))}
        </select>
        {item.classificationBasis && (
          <div className="detail-basis">分类依据：{item.classificationBasis}</div>
        )}
      </section>

      <section className="detail-section">
        <div className="detail-label">标签</div>
        <div className="detail-tags">
          {item.tags.length === 0 && <span className="detail-empty">暂无标签</span>}
          {item.tags.map((tag) => (
            <span key={tag} className="tag-chip">
              #{tag}
              <button
                type="button"
                aria-label={`移除标签 ${tag}`}
                onClick={() => onUpdateTags(item.tags.filter((t) => t !== tag))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="tag-input-row">
          <input
            className="detail-input"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addTag()
              }
              e.stopPropagation()
            }}
            placeholder="添加标签，回车确认"
            maxLength={20}
            aria-label="添加标签"
          />
          <button type="button" className="btn btn-ghost btn-sm" onClick={addTag} disabled={!tagInput.trim()}>
            添加
          </button>
        </div>
      </section>

      <section className="detail-section">
        <div className="detail-label">归档信息</div>
        <dl className="detail-meta">
          <dt>当前分类</dt>
          <dd>{categoryName(item.categoryId)}</dd>
          <dt>归档时间</dt>
          <dd>{formatDateTime(item.archivedAt)}</dd>
          <dt>创建时间</dt>
          <dd>{formatDateTime(item.createdAt)}</dd>
          <dt>最近打开</dt>
          <dd>{item.lastOpenedAt ? formatDateTime(item.lastOpenedAt) : '尚未打开'}</dd>
          <dt>内容哈希</dt>
          <dd className="mono" title={item.contentHash ?? ''}>
            {shortHash(item.contentHash)}
          </dd>
          <dt>原位置</dt>
          <dd className="mono path" title={item.originalPath}>
            {item.originalPath}
          </dd>
          <dt>Vault 位置</dt>
          <dd className="mono path" title={item.vaultPath}>
            {item.vaultPath}
          </dd>
        </dl>
      </section>
    </aside>
  )
}
