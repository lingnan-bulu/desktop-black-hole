import { motion } from 'framer-motion'

export type GhostPhase = 'flying' | 'holding' | 'swallowed' | 'rejected'

export interface Ghost {
  id: string
  name: string
  startX: number
  startY: number
  phase: GhostPhase
  progressLabel: string
  percent: number | null
}

interface Props {
  ghosts: Ghost[]
  center: { x: number; y: number }
  reducedMotion: boolean
}

const GHOST_W = 112
const GHOST_H = 72

function flightPoints(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  n: number,
  reverse: boolean
): number[][] {
  const dx = tx - sx
  const dy = ty - sy
  const dist = Math.hypot(dx, dy) || 1
  const cx = (sx + tx) / 2
  const cy = (sy + ty) / 2 - Math.max(46, Math.abs(dx) * 0.14)
  const nx = -dy / dist
  const ny = dx / dist
  const swirl = reverse ? 0 : Math.min(96, Math.max(34, dist * 0.26))
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const u = 1 - t
    const bend = Math.sin(t * Math.PI * 1.15) * swirl * (1 - t * 0.25)
    const px = u * u * sx + 2 * u * t * cx + t * t * tx + nx * bend
    const py = u * u * sy + 2 * u * t * cy + t * t * ty + ny * bend
    if (reverse) {
      xs.unshift(px - GHOST_W / 2)
      ys.unshift(py - GHOST_H / 2)
    } else {
      xs.push(px - GHOST_W / 2)
      ys.push(py - GHOST_H / 2)
    }
  }
  // When reversing, points were inserted at the front: xs is still ordered from
  // target to start because we unshifted each successive (increasing-t) point.
  return [xs, ys]
}

function ghostMotion(g: Ghost, center: { x: number; y: number }, reducedMotion: boolean) {
  const tx = center.x - GHOST_W / 2
  const ty = center.y - GHOST_H / 2
  const sx = g.startX - GHOST_W / 2
  const sy = g.startY - GHOST_H / 2

  switch (g.phase) {
    case 'flying': {
      const [xs, ys] = flightPoints(g.startX, g.startY, center.x, center.y, 7, false)
      return {
        animate: {
          x: reducedMotion ? tx : xs,
          y: reducedMotion ? ty : ys,
          scale: reducedMotion ? 0.42 : [1, 0.86, 0.7, 0.55, 0.42, 0.3, 0.18],
          rotate: reducedMotion ? 0 : [0, -14, 22, -28, 34, -42, 52],
          opacity: 1
        },
        transition: reducedMotion
          ? { duration: 0.1 }
          : {
              duration: 0.56,
              times: [0, 0.16, 0.32, 0.48, 0.64, 0.8, 1],
              ease: [0.42, 0.02, 0.8, 0.85]
            }
      }
    }
    case 'holding':
      return {
        animate: {
          x: tx,
          y: ty,
          scale: reducedMotion ? 0.38 : [0.38, 0.3, 0.38],
          rotate: reducedMotion ? 0 : [0, 10, -8, 0],
          opacity: 0.96
        },
        transition: reducedMotion
          ? { duration: 0.08 }
          : { duration: 0.85, repeat: Infinity, ease: 'easeInOut' }
      }
    case 'swallowed':
      return {
        animate: { x: tx, y: ty, scale: 0.04, rotate: 92, opacity: 0 },
        transition: { duration: reducedMotion ? 0.08 : 0.32, ease: 'easeIn' }
      }
    case 'rejected': {
      const [xs, ys] = flightPoints(g.startX, g.startY, center.x, center.y, 5, true)
      return {
        animate: {
          x: reducedMotion ? sx : xs,
          y: reducedMotion ? sy : ys,
          scale: reducedMotion ? 1 : [0.38, 0.72, 1],
          rotate: reducedMotion ? 0 : [0, 10, -4, 0],
          opacity: 1
        },
        transition: reducedMotion
          ? { duration: 0.1 }
          : { duration: 0.38, times: [0, 0.28, 1], ease: 'easeOut' }
      }
    }
  }
}

export default function IngestLayer({ ghosts, center, reducedMotion }: Props): JSX.Element {
  return (
    <div className="ingest-layer" aria-hidden="true">
      {ghosts.map((g) => {
        const { animate, transition } = ghostMotion(g, center, reducedMotion)
        return (
          <motion.div
            key={g.id}
            className={`ingest-ghost ingest-${g.phase}`}
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              width: GHOST_W,
              height: GHOST_H,
              zIndex: 6
            }}
            initial={{
              x: g.startX - GHOST_W / 2,
              y: g.startY - GHOST_H / 2,
              scale: 1,
              rotate: 0,
              opacity: 1
            }}
            animate={animate}
            transition={transition}
            data-testid="ingest-ghost"
            data-phase={g.phase}
          >
            <div className="ghost-card glass">
              <span className="ghost-icon">✦</span>
              <span className="ghost-name" title={g.name}>
                {g.name}
              </span>
              {g.phase === 'holding' && g.percent !== null && (
                <span className="ghost-bar">
                  <span className="ghost-bar-fill" style={{ width: `${Math.max(4, g.percent)}%` }} />
                </span>
              )}
            </div>
            {(g.phase === 'holding' || g.phase === 'rejected') && (
              <div
                className={`ghost-status${g.phase === 'rejected' ? ' reject' : ''}`}
                data-testid="ingest-ghost-status"
              >
                {g.progressLabel}
              </div>
            )}
          </motion.div>
        )
      })}
    </div>
  )
}
