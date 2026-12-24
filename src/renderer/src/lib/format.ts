import { CATEGORY_MAP } from '@shared/categories'
import type { VaultItem } from '@shared/types'

export function basename(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? p
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

export function formatDate(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts)
  return `${formatDate(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const EXT_EMOJI: Record<string, string> = {
  pdf: '📕',
  doc: '📘',
  docx: '📘',
  pages: '📘',
  rtf: '📘',
  xls: '📗',
  xlsx: '📗',
  csv: '📗',
  numbers: '📗',
  ppt: '📙',
  pptx: '📙',
  key: '📙',
  txt: '📄',
  md: '📝',
  log: '📄',
  jpg: '🏞️',
  jpeg: '🏞️',
  png: '🏞️',
  gif: '🎞️',
  webp: '🏞️',
  svg: '🎨',
  psd: '🎨',
  ai: '🎨',
  fig: '🎨',
  mp4: '🎬',
  mov: '🎬',
  mkv: '🎬',
  avi: '🎬',
  webm: '🎬',
  mp3: '🎵',
  wav: '🎵',
  flac: '🎵',
  m4a: '🎵',
  aac: '🎵',
  zip: '🗜️',
  rar: '🗜️',
  '7z': '🗜️',
  tar: '🗜️',
  gz: '🗜️',
  dmg: '💽',
  iso: '💽',
  exe: '⚙️',
  msi: '⚙️',
  js: '💻',
  ts: '💻',
  tsx: '💻',
  jsx: '💻',
  py: '💻',
  html: '💻',
  css: '💻',
  json: '💻'
}

export function itemEmoji(item: Pick<VaultItem, 'itemType' | 'extension' | 'categoryId'>): string {
  if (item.itemType === 'folder') return '📁'
  if (item.itemType === 'shortcut' || item.itemType === 'alias') return '🔗'
  if (item.extension && EXT_EMOJI[item.extension]) return EXT_EMOJI[item.extension]
  return CATEGORY_MAP[item.categoryId]?.icon ?? '📄'
}

export function itemTypeLabel(item: Pick<VaultItem, 'itemType' | 'extension'>): string {
  if (item.itemType === 'folder') return '文件夹'
  if (item.itemType === 'shortcut') return '快捷方式'
  if (item.itemType === 'alias') return '别名'
  if (item.extension) return item.extension.toUpperCase()
  return '文件'
}

export function shortHash(hash: string | null): string {
  if (!hash) return '—'
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`
}
