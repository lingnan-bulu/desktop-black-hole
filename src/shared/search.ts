import { categoryName } from './categories'
import type { VaultItem } from './types'

export interface SearchHit {
  item: VaultItem
  score: number
}

export function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
}

export function searchItems(items: VaultItem[], query: string): VaultItem[] {
  const tokens = tokenizeQuery(query)
  if (tokens.length === 0) return items
  const hits: SearchHit[] = []
  for (const item of items) {
    const name = item.displayName.toLowerCase()
    const original = item.originalName.toLowerCase()
    const ext = (item.extension ?? '').toLowerCase()
    const category = categoryName(item.categoryId).toLowerCase()
    const tags = item.tags.map((t) => t.toLowerCase())
    const basis = (item.classificationBasis ?? '').toLowerCase()
    const fullPath = item.originalPath.toLowerCase()
    let matched = true
    let score = 0
    for (const token of tokens) {
      const bare = token.startsWith('.') ? token.slice(1) : token
      if (name.includes(token)) score += 6
      else if (original.includes(token)) score += 4
      else if (ext === bare || ext.includes(bare)) score += 3
      else if (tags.some((t) => t.includes(token))) score += 3
      else if (category.includes(token)) score += 2
      else if (basis.includes(token)) score += 1
      else if (fullPath.includes(token)) score += 1
      else {
        matched = false
        break
      }
    }
    if (matched) hits.push({ item, score })
  }
  hits.sort((a, b) => b.score - a.score || b.item.archivedAt - a.item.archivedAt)
  return hits.map((h) => h.item)
}
