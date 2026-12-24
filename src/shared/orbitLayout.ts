import type { CategoryId, VaultItem } from './types'

export const CARD_W = 116
export const CARD_H = 100

export interface Point {
  x: number
  y: number
}

export type LayoutMode = 'overview' | 'category' | 'search'

export interface OrbitRing {
  rx: number
  ry: number
}

export interface CardPlacement {
  itemId: string
  x: number
  y: number
  ring: number
  angle: number
  /** 沿椭圆弧长的归一化位置（0..1），与 CSS offset-path 的 offset-distance 对齐 */
  fraction: number
  rx: number
  ry: number
  rotate: number
}

export interface LayoutInput {
  mode: LayoutMode
  items: VaultItem[]
  viewport: { width: number; height: number }
  page?: number
}

export interface LayoutResult {
  center: Point
  scale: number
  blackHoleRadius: number
  /** 三条轨道椭圆半径，依次为内圈装饰环 / 主卡片轨道 / 外圈（分页卡片 + 装饰） */
  rings: OrbitRing[]
  cards: CardPlacement[]
  page: number
  pageSize: number
  totalPages: number
  totalItems: number
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function layoutScale(viewport: { width: number; height: number }): number {
  return clamp(Math.min(viewport.width / 1440, viewport.height / 900), 0.62, 1.15)
}

/** 椭圆弧长参数化：返回沿椭圆均匀分布弧长的点，避免卡片在短轴两端拥挤重叠。 */
function ellipsePointAtFraction(rx: number, ry: number, fraction: number, phase = 0): { x: number; y: number; angle: number } {
  const steps = 720
  const lengths: number[] = [0]
  let total = 0
  let prevX = rx
  let prevY = 0
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2
    const x = rx * Math.cos(t)
    const y = ry * Math.sin(t)
    total += Math.hypot(x - prevX, y - prevY)
    lengths.push(total)
    prevX = x
    prevY = y
  }
  const target = (((fraction % 1) + 1) % 1) * total
  let lo = 0
  let hi = steps
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (lengths[mid] < target) lo = mid + 1
    else hi = mid
  }
  const idx = Math.max(1, lo)
  const segLen = lengths[idx] - lengths[idx - 1] || 1
  const local = (target - lengths[idx - 1]) / segLen
  const t0 = ((idx - 1) / steps) * Math.PI * 2
  const t1 = (idx / steps) * Math.PI * 2
  const t = t0 + (t1 - t0) * local
  const angle = t + phase
  return { x: rx * Math.cos(angle), y: ry * Math.sin(angle), angle }
}

function ellipsePerimeter(rx: number, ry: number): number {
  // Ramanujan 近似
  const h = ((rx - ry) / (rx + ry)) ** 2
  return Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)))
}

function capacity(rx: number, ry: number, itemSize: number, gap: number, max: number): number {
  const fit = Math.floor(ellipsePerimeter(rx, ry) / (itemSize + gap))
  return clamp(fit, 1, max)
}

// 让第一张卡片从椭圆顶部附近开始分布，避免全部堆在右侧
const START_PHASE = 0.75

export function layoutOrbit(input: LayoutInput): LayoutResult {
  const { viewport, mode } = input
  const scale = layoutScale(viewport)
  const cx = viewport.width / 2
  const cy = viewport.height * 0.45
  const center: Point = { x: cx, y: cy }
  const blackHoleRadius = 140 * scale

  const rings: OrbitRing[] = [
    { rx: 318 * scale, ry: 176 * scale },
    { rx: 420 * scale, ry: 232 * scale },
    { rx: 486 * scale, ry: 282 * scale }
  ]
  const mainRing = rings[1]
  const outerRing = rings[2]

  const innerCap = capacity(mainRing.rx, mainRing.ry, CARD_W, 20, 10)
  const outerCardCap = capacity(outerRing.rx, outerRing.ry, CARD_W, 20, 12)

  const cards: CardPlacement[] = []
  let page = 0
  let pageSize = 0
  let totalPages = 1
  let totalItems = input.items.length

  const place = (item: VaultItem, ring: number, index: number, count: number, extraPhase: number, tiltSeed: number): void => {
    const r = ring === 0 ? mainRing : outerRing
    const fraction = (index / Math.max(count, 1) + START_PHASE + extraPhase) % 1
    const pt = ellipsePointAtFraction(r.rx, r.ry, fraction, 0)
    cards.push({
      itemId: item.id,
      x: cx + pt.x,
      y: cy + pt.y,
      ring,
      angle: pt.angle,
      fraction,
      rx: r.rx,
      ry: r.ry,
      rotate: orbitTilt(tiltSeed, pt.angle)
    })
  }

  if (mode === 'overview') {
    totalItems = input.items.length
    pageSize = innerCap
    const visible = input.items.slice(0, innerCap)
    visible.forEach((item, i) => place(item, 0, i, visible.length, 0, i))
  } else {
    pageSize = innerCap + outerCardCap
    totalPages = Math.max(1, Math.ceil(input.items.length / pageSize))
    page = clamp(input.page ?? 0, 0, totalPages - 1)
    totalItems = input.items.length
    const start = page * pageSize
    const pageItems = input.items.slice(start, start + pageSize)
    const innerCount = Math.min(innerCap, pageItems.length)
    const outerCount = pageItems.length - innerCount
    pageItems.forEach((item, i) => {
      if (i < innerCount) {
        place(item, 0, i, innerCount, 0, i)
      } else {
        place(item, 1, i - innerCount, outerCount, 0.5 / Math.max(outerCount, 1), i)
      }
    })
  }

  return {
    center,
    scale,
    blackHoleRadius,
    rings,
    cards,
    page,
    pageSize,
    totalPages,
    totalItems
  }
}

function orbitTilt(index: number, angle: number): number {
  const base = Math.sin(angle) * 4
  return Math.round((base + (index % 2 === 0 ? -1.5 : 1.5)) * 10) / 10
}

/** 概览中展示的“最近加入/常用/最近打开”文件 */
export function recentItems(items: VaultItem[], limit: number): VaultItem[] {
  return [...items]
    .sort((a, b) => {
      const ka = Math.max(a.archivedAt, a.lastOpenedAt ?? 0)
      const kb = Math.max(b.archivedAt, b.lastOpenedAt ?? 0)
      return kb - ka
    })
    .slice(0, limit)
}

export function countByCategory(items: VaultItem[]): Partial<Record<CategoryId, number>> {
  const counts: Partial<Record<CategoryId, number>> = {}
  for (const it of items) {
    counts[it.categoryId] = (counts[it.categoryId] ?? 0) + 1
  }
  return counts
}
