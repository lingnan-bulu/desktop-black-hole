import type { CategoryId, ItemType } from '@shared/types'

export interface ClassificationInput {
  name: string
  extension: string | null
  itemType: ItemType
}

export interface ClassificationResult {
  categoryId: CategoryId
  tags: string[]
  basis: string
  confident: boolean
}

const EXT_CATEGORY: Record<string, CategoryId> = {}

function register(category: CategoryId, exts: string[]): void {
  for (const e of exts) EXT_CATEGORY[e] = category
}

register('documents', [
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'rtf', 'csv', 'pages',
  'numbers', 'key', 'odt', 'ods', 'odp', 'epub', 'mobi', 'wps', 'tex', 'log', 'json', 'xml', 'yaml', 'yml'
])
register('images', [
  'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'tif', 'tiff', 'heic', 'heif', 'raw',
  'cr2', 'nef', 'arw', 'dng', 'psd', 'ai', 'icns', 'ico', 'avif'
])
register('videos', ['mp4', 'mov', 'avi', 'mkv', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', 'ts', '3gp', 'rmvb'])
register('audio', ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'wma', 'aiff', 'ape', 'opus', 'mid', 'midi'])
register('archives', ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'iso', 'dmg', 'pkg', 'cab'])
register('apps', ['lnk', 'alias', 'app', 'url', 'webloc', 'desktop', 'exe', 'msi', 'apk'])

const TAG_RULES: Array<{ tag: string; keywords: string[] }> = [
  { tag: '会议', keywords: ['会议', '纪要', 'meeting', 'minutes', '周会', '例会'] },
  { tag: '项目', keywords: ['项目', 'project', '需求', 'prd', '方案', '计划'] },
  { tag: '设计', keywords: ['设计', 'design', '原型', 'figma', 'ui', 'ux', '海报', 'banner'] },
  { tag: '预算', keywords: ['预算', '报价', '财务', '发票', '合同', '报销', 'budget', 'invoice'] },
  { tag: '报告', keywords: ['报告', 'report', '总结', '复盘', '周报', '月报', '年报'] },
  { tag: '截图', keywords: ['截图', 'screenshot', 'screen shot', '截屏'] },
  { tag: '简历', keywords: ['简历', 'resume', 'cv'] }
]

export function getExtension(name: string): string | null {
  const base = name.toLowerCase()
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return null
  return base.slice(idx + 1)
}

export function classify(input: ClassificationInput): ClassificationResult {
  const { extension, itemType } = input
  const tags = suggestTags(input.name)

  if (itemType === 'folder') {
    return { categoryId: 'folders', tags, basis: '文件类型：文件夹', confident: true }
  }
  if (itemType === 'shortcut' || itemType === 'alias') {
    return { categoryId: 'apps', tags, basis: `文件类型：快捷方式${extension ? ` (.${extension})` : ''}`, confident: true }
  }
  if (extension && EXT_CATEGORY[extension]) {
    const categoryId = EXT_CATEGORY[extension]
    return { categoryId, tags, basis: `扩展名 .${extension}`, confident: true }
  }
  if (extension) {
    return { categoryId: 'others', tags, basis: `未识别的扩展名 .${extension}，归入其他`, confident: false }
  }
  return { categoryId: 'others', tags, basis: '无扩展名，归入其他', confident: false }
}

export function suggestTags(name: string): string[] {
  const lower = name.toLowerCase()
  const tags: string[] = []
  for (const rule of TAG_RULES) {
    if (rule.keywords.some((k) => lower.includes(k))) tags.push(rule.tag)
  }
  return tags
}
