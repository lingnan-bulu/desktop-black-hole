import { describe, expect, it } from 'vitest'
import { CARD_H, CARD_W, countByCategory, layoutOrbit, recentItems } from '@shared/orbitLayout'
import type { CategoryId, VaultItem } from '@shared/types'

function makeItem(i: number, categoryId: CategoryId = 'documents', archivedAt = i): VaultItem {
  return {
    id: `item-${i}`,
    originalPath: `/Desktop/file-${i}.txt`,
    vaultPath: `/Vault/${categoryId}/file-${i}.txt`,
    originalName: `file-${i}.txt`,
    displayName: `file-${i}.txt`,
    extension: 'txt',
    itemType: 'file',
    categoryId,
    sizeBytes: 1,
    contentHash: null,
    createdAt: archivedAt,
    archivedAt,
    lastOpenedAt: null,
    status: 'archived',
    tags: [],
    classificationBasis: '扩展名 .txt'
  }
}

const VIEWPORT = { width: 1440, height: 900 }

describe('layoutOrbit overview', () => {
  it('places recent items on the main orbit and exposes ring geometry', () => {
    const items = [
      ...Array.from({ length: 12 }, (_, i) => makeItem(i, 'documents', 100 + i)),
      makeItem(20, 'images', 500),
      makeItem(21, 'images', 501),
      makeItem(22, 'audio', 502)
    ]
    const layout = layoutOrbit({
      mode: 'overview',
      items: recentItems(items, 12),
      viewport: VIEWPORT
    })
    expect(layout.totalItems).toBe(12)
    expect(layout.cards.length).toBe(layout.pageSize)
    expect(layout.cards.length).toBeLessThanOrEqual(10)
    expect(layout.cards.every((c) => c.ring === 0)).toBe(true)
    expect(layout.rings).toHaveLength(3)
    expect(layout.rings[0].rx).toBeLessThan(layout.rings[1].rx)
    expect(layout.rings[1].rx).toBeLessThan(layout.rings[2].rx)
    expect(layout.rings[0].ry).toBeLessThan(layout.rings[1].ry)
    expect(layout.rings[1].ry).toBeLessThan(layout.rings[2].ry)
    expect(layout.rings[1].rx).toBeGreaterThan(layout.rings[1].ry)
    expect(layout.totalPages).toBe(1)
    expect(layout.center).toEqual({ x: 720, y: 900 * 0.45 })
    expect(layout.blackHoleRadius).toBeCloseTo(140, 5)
  })

  it('places every card on its ellipse with evenly distributed arc fractions', () => {
    const items = Array.from({ length: 10 }, (_, i) => makeItem(i, 'documents', 100 + i))
    const layout = layoutOrbit({ mode: 'overview', items, viewport: VIEWPORT })
    expect(layout.cards).toHaveLength(10)
    const fractions = new Set<string>()
    for (const c of layout.cards) {
      const nx = (c.x - layout.center.x) / c.rx
      const ny = (c.y - layout.center.y) / c.ry
      expect(nx * nx + ny * ny).toBeCloseTo(1, 6)
      expect(c.fraction).toBeGreaterThanOrEqual(0)
      expect(c.fraction).toBeLessThan(1)
      fractions.add(c.fraction.toFixed(6))
    }
    expect(fractions.size).toBe(layout.cards.length)
  })

  it('distributes cards along the elliptical orbit without overlap', () => {
    const items = Array.from({ length: 10 }, (_, i) => makeItem(i, 'documents', 100 + i))
    const layout = layoutOrbit({ mode: 'overview', items, viewport: VIEWPORT })
    const distances: number[] = []
    for (let i = 0; i < layout.cards.length; i++) {
      const a = layout.cards[i]
      const b = layout.cards[(i + 1) % layout.cards.length]
      distances.push(Math.hypot(a.x - b.x, a.y - b.y))
    }
    const min = Math.min(...distances)
    const max = Math.max(...distances)
    expect(max / min).toBeLessThan(2.3)
    expect(min).toBeGreaterThan(100)
    for (let i = 0; i < layout.cards.length; i++) {
      for (let j = i + 1; j < layout.cards.length; j++) {
        const dx = Math.abs(layout.cards[i].x - layout.cards[j].x)
        const dy = Math.abs(layout.cards[i].y - layout.cards[j].y)
        expect(dx >= CARD_W || dy >= CARD_H).toBe(true)
      }
    }
  })

  it('keeps cards on the main region in category and search modes', () => {
    const items = Array.from({ length: 4 }, (_, i) => makeItem(i))
    for (const mode of ['category', 'search'] as const) {
      const layout = layoutOrbit({ mode, items, viewport: VIEWPORT })
      expect(layout.cards).toHaveLength(4)
      expect(layout.cards.every((c) => c.ring === 0)).toBe(true)
      expect(layout.totalPages).toBe(1)
    }
  })
})

describe('layoutOrbit pagination', () => {
  const items = Array.from({ length: 60 }, (_, i) => makeItem(i, 'documents', 100 + i))

  it('paginates category results across inner and outer rings', () => {
    const layout = layoutOrbit({
      mode: 'category',
      items,
      viewport: VIEWPORT,
      page: 0
    })
    expect(layout.totalItems).toBe(60)
    expect(layout.totalPages).toBe(Math.ceil(60 / layout.pageSize))
    expect(layout.cards).toHaveLength(layout.pageSize)
    const outer = layout.cards.filter((c) => c.ring === 1)
    expect(outer.length).toBeGreaterThan(0)
    expect(layout.cards.filter((c) => c.ring === 0).length).toBeLessThanOrEqual(10)
    expect(new Set(layout.cards.map((c) => c.itemId)).size).toBe(layout.cards.length)
    for (const c of layout.cards) {
      const nx = (c.x - layout.center.x) / c.rx
      const ny = (c.y - layout.center.y) / c.ry
      expect(nx * nx + ny * ny).toBeCloseTo(1, 6)
    }
  })

  it('returns the remaining items on the last page and clamps out-of-range pages', () => {
    const first = layoutOrbit({ mode: 'search', items, viewport: VIEWPORT, page: 0 })
    const last = layoutOrbit({
      mode: 'search',
      items,
      viewport: VIEWPORT,
      page: first.totalPages - 1
    })
    const expectedLast = 60 - first.pageSize * (first.totalPages - 1)
    expect(last.cards).toHaveLength(expectedLast)
    expect(last.page).toBe(first.totalPages - 1)

    const clamped = layoutOrbit({ mode: 'search', items, viewport: VIEWPORT, page: 999 })
    expect(clamped.page).toBe(first.totalPages - 1)
  })

  it('scales down on small viewports but stays within bounds', () => {
    const small = layoutOrbit({ mode: 'overview', items: [], viewport: { width: 800, height: 600 } })
    expect(small.scale).toBeCloseTo(0.62, 5)
    expect(small.cards).toEqual([])
    expect(small.blackHoleRadius).toBeCloseTo(140 * 0.62, 5)

    const huge = layoutOrbit({
      mode: 'overview',
      items: [],
      viewport: { width: 4000, height: 3000 }
    })
    expect(huge.scale).toBeCloseTo(1.15, 5)
  })
})

describe('recentItems and countByCategory', () => {
  it('orders by most recent archive or open time and respects the limit', () => {
    const items = [
      makeItem(1, 'documents', 100),
      { ...makeItem(2, 'documents', 200), lastOpenedAt: 900 },
      makeItem(3, 'documents', 300),
      makeItem(4, 'documents', 400)
    ]
    expect(recentItems(items, 2).map((i) => i.id)).toEqual(['item-2', 'item-4'])
    expect(recentItems(items, 10)).toHaveLength(4)
  })

  it('counts items per category', () => {
    const counts = countByCategory([
      makeItem(1, 'documents'),
      makeItem(2, 'documents'),
      makeItem(3, 'videos')
    ])
    expect(counts).toEqual({ documents: 2, videos: 1 })
  })
})
