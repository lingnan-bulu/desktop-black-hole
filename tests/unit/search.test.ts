import { describe, expect, it } from 'vitest'
import { searchItems, tokenizeQuery } from '@shared/search'
import type { VaultItem } from '@shared/types'

function makeItem(overrides: Partial<VaultItem>): VaultItem {
  return {
    id: 'item',
    originalPath: '/Users/me/Desktop/file.txt',
    vaultPath: '/Vault/documents/file.txt',
    originalName: 'file.txt',
    displayName: 'file.txt',
    extension: 'txt',
    itemType: 'file',
    categoryId: 'documents',
    sizeBytes: 10,
    contentHash: null,
    createdAt: 1,
    archivedAt: 1,
    lastOpenedAt: null,
    status: 'archived',
    tags: [],
    classificationBasis: '扩展名 .txt',
    ...overrides
  }
}

const items: VaultItem[] = [
  makeItem({
    id: 'a',
    displayName: '2026 预算报告.xlsx',
    originalName: '2026 预算报告.xlsx',
    extension: 'xlsx',
    tags: ['预算', '报告'],
    archivedAt: 1000,
    originalPath: '/Users/me/Desktop/财务/2026 预算报告.xlsx'
  }),
  makeItem({
    id: 'b',
    displayName: 'vacation.jpg',
    originalName: 'vacation.jpg',
    extension: 'jpg',
    categoryId: 'images',
    tags: ['截图'],
    archivedAt: 2000,
    originalPath: '/Users/me/Pictures/trips/vacation.jpg'
  }),
  makeItem({
    id: 'c',
    displayName: '项目周会纪要.docx',
    originalName: '项目周会纪要.docx',
    extension: 'docx',
    tags: ['会议', '项目'],
    archivedAt: 3000,
    originalPath: '/Users/me/Desktop/项目周会纪要.docx'
  })
]

describe('tokenizeQuery', () => {
  it('splits on whitespace and lowercases', () => {
    expect(tokenizeQuery('  Budget   REPORT ')).toEqual(['budget', 'report'])
    expect(tokenizeQuery('   ')).toEqual([])
  })
})

describe('searchItems', () => {
  it('returns all items for an empty query', () => {
    expect(searchItems(items, '   ')).toHaveLength(3)
  })

  it('matches display names, tags, extensions, categories and paths', () => {
    expect(searchItems(items, '预算').map((i) => i.id)).toEqual(['a'])
    expect(searchItems(items, '截图').map((i) => i.id)).toEqual(['b'])
    expect(searchItems(items, '.jpg').map((i) => i.id)).toEqual(['b'])
    expect(searchItems(items, '图片').map((i) => i.id)).toEqual(['b'])
    expect(searchItems(items, 'trips').map((i) => i.id)).toEqual(['b'])
    expect(searchItems(items, '会议').map((i) => i.id)).toEqual(['c'])
  })

  it('requires all tokens to match (AND semantics)', () => {
    expect(searchItems(items, '项目 周会').map((i) => i.id)).toEqual(['c'])
    expect(searchItems(items, '项目 预算')).toEqual([])
  })

  it('ranks name matches ahead of tag matches and then by recency', () => {
    // "报告" is both in a display name and tag (item a) and only in tag (none other)
    const taggedOnly = makeItem({
      id: 'd',
      displayName: 'misc.pdf',
      originalName: 'misc.pdf',
      extension: 'pdf',
      tags: ['报告'],
      archivedAt: 9000
    })
    const ranked = searchItems([taggedOnly, ...items], '报告')
    expect(ranked[0].id).toBe('a')
    expect(ranked[1].id).toBe('d')
  })

  it('is case-insensitive', () => {
    expect(searchItems(items, 'VACATION').map((i) => i.id)).toEqual(['b'])
  })
})
