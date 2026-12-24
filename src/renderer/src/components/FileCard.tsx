import { memo } from 'react'
import { motion } from 'framer-motion'
import { CARD_H, CARD_W, type CardPlacement, type Point } from '@shared/orbitLayout'
import { categoryName } from '@shared/categories'
import type { VaultItem } from '@shared/types'
import { formatBytes, formatDate, itemTypeLabel } from '../lib/format'
import TypeIcon from './TypeIcon'

interface Props {
  item: VaultItem
  placement: CardPlacement
  center: Point
  selected: boolean
  reducedMotion: boolean
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onContextMenu: (id: string, x: number, y: number) => void
}

function FileCardInner({
  item,
  placement,
  center,
  selected,
  reducedMotion,
  onSelect,
  onOpen,
  onContextMenu
}: Props): JSX.Element {
  const typeLabel = itemTypeLabel(item)
  const date = formatDate(item.archivedAt)
  const orbitDuration = placement.ring === 0 ? 104 : 148
  const slotStyle = {
    width: CARD_W,
    height: CARD_H,
    zIndex: selected ? 30 : 6,
    offsetPath: `ellipse(${placement.rx}px ${placement.ry}px at ${center.x}px ${center.y}px)`,
    offsetDistance: `${placement.fraction * 100}%`,
    offsetAnchor: '50% 50%',
    offsetRotate: '0deg',
    animationDuration: `${orbitDuration}s`,
    animationDelay: `${-placement.fraction * orbitDuration}s`,
    '--float-delay': `${-((placement.angle / (Math.PI * 2)) * 6)}s`,
    '--tilt': `${placement.rotate}deg`
  } as React.CSSProperties

  return (
    <div
      className={`orbit-card-slot ring-${placement.ring}${selected ? ' selected' : ''}`}
      style={slotStyle}
      data-testid="file-card"
      data-item-id={item.id}
      data-item-name={item.displayName}
    >
      <motion.div
        className="file-card-wrap orbit-card-float"
        initial={reducedMotion ? { opacity: 0, scale: 1 } : { opacity: 0, scale: 0.35 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.3, transition: { duration: 0.18 } }}
        transition={reducedMotion ? { duration: 0.08 } : { type: 'spring', stiffness: 230, damping: 22, mass: 0.85 }}
        onClick={(e) => {
          e.stopPropagation()
          onSelect(item.id)
        }}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onOpen(item.id)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onSelect(item.id)
          onContextMenu(item.id, e.clientX, e.clientY)
        }}
        role="button"
        tabIndex={0}
        aria-label={`${item.displayName}，${typeLabel}，归档于 ${date}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onOpen(item.id)
          if (e.key === ' ') onSelect(item.id)
        }}
      >
        <div className={`file-card${selected ? ' selected' : ''}`}>
          <div className="file-card-icon">
            <TypeIcon categoryId={item.categoryId} size={34} />
          </div>
          <div className="file-card-name" title={item.displayName}>
            {item.displayName}
          </div>
          <div className="file-card-hover-meta">
            <span>{typeLabel}</span>
            <span className="dot">·</span>
            <span>{formatBytes(item.sizeBytes)}</span>
            <span className="dot">·</span>
            <span>{categoryName(item.categoryId)}</span>
          </div>
          {item.status === 'needs_recovery' && <span className="card-warning">待确认</span>}
        </div>
      </motion.div>
    </div>
  )
}

export default memo(FileCardInner)
