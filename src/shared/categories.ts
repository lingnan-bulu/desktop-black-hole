import type { Category, CategoryId } from './types'

export const CATEGORIES: Category[] = [
  { id: 'documents', name: '文档', icon: '📄', color: '#6ea8ff', sortOrder: 1 },
  { id: 'images', name: '图片', icon: '🖼️', color: '#c084fc', sortOrder: 2 },
  { id: 'videos', name: '视频', icon: '🎬', color: '#fb7185', sortOrder: 3 },
  { id: 'audio', name: '音频', icon: '🎵', color: '#fbbf24', sortOrder: 4 },
  { id: 'archives', name: '压缩包', icon: '📦', color: '#34d399', sortOrder: 5 },
  { id: 'folders', name: '文件夹', icon: '📁', color: '#60a5fa', sortOrder: 6 },
  { id: 'apps', name: '软件/快捷方式', icon: '🚀', color: '#a78bfa', sortOrder: 7 },
  { id: 'others', name: '其他', icon: '✨', color: '#94a3b8', sortOrder: 8 }
]

export const CATEGORY_MAP: Record<CategoryId, Category> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c])
) as Record<CategoryId, Category>

export function categoryName(id: CategoryId): string {
  return CATEGORY_MAP[id]?.name ?? '其他'
}
