import { describe, expect, it } from 'vitest'
import { classify, getExtension, suggestTags } from '../../src/main/services/classifier'

describe('getExtension', () => {
  it('extracts the last extension in lower case', () => {
    expect(getExtension('Report.PDF')).toBe('pdf')
    expect(getExtension('archive.tar.gz')).toBe('gz')
  })

  it('returns null for dotfiles and trailing dots', () => {
    expect(getExtension('.bashrc')).toBeNull()
    expect(getExtension('name.')).toBeNull()
    expect(getExtension('README')).toBeNull()
  })
})

describe('suggestTags', () => {
  it('derives keyword tags from names case-insensitively', () => {
    expect(suggestTags('2026年预算报告.xlsx').sort()).toEqual(['报告', '预算'].sort())
    expect(suggestTags('Weekly Meeting minutes.docx')).toContain('会议')
    expect(suggestTags('PRD-v2.md')).toContain('项目')
    expect(suggestTags('screenshot-2026.png')).toContain('截图')
    expect(suggestTags('resume-张三.pdf')).toContain('简历')
  })

  it('returns no tags for unrelated names', () => {
    expect(suggestTags('a1b2c3.bin')).toEqual([])
  })
})

describe('classify', () => {
  it.each([
    ['contract.pdf', 'pdf', 'documents'],
    ['notes.md', 'md', 'documents'],
    ['photo.JPG', 'jpg', 'images'],
    ['clip.mp4', 'mp4', 'videos'],
    ['song.flac', 'flac', 'audio'],
    ['backup.tar.gz', 'gz', 'archives'],
    ['tool.exe', 'exe', 'apps']
  ])('maps %s to %s', (name, extension, expected) => {
    const res = classify({ name, extension, itemType: 'file' })
    expect(res.categoryId).toBe(expected)
    expect(res.confident).toBe(true)
    expect(res.basis).toContain(extension)
  })

  it('classifies folders and shortcuts by type', () => {
    expect(classify({ name: '项目资料', extension: null, itemType: 'folder' })).toMatchObject({
      categoryId: 'folders',
      basis: '文件类型：文件夹'
    })
    expect(classify({ name: 'WeChat.lnk', extension: 'lnk', itemType: 'shortcut' })).toMatchObject({
      categoryId: 'apps'
    })
    expect(classify({ name: 'Safari', extension: null, itemType: 'alias' })).toMatchObject({
      categoryId: 'apps'
    })
  })

  it('puts unknown or missing extensions into others without confidence', () => {
    const unknown = classify({ name: 'data.xyz', extension: 'xyz', itemType: 'file' })
    expect(unknown.categoryId).toBe('others')
    expect(unknown.confident).toBe(false)
    expect(unknown.basis).toContain('.xyz')

    const none = classify({ name: 'Makefile', extension: null, itemType: 'file' })
    expect(none.categoryId).toBe('others')
    expect(none.confident).toBe(false)
    expect(none.basis).toContain('无扩展名')
  })

  it('attaches keyword tags alongside category classification', () => {
    const res = classify({ name: '设计评审报告.pptx', extension: 'pptx', itemType: 'file' })
    expect(res.categoryId).toBe('documents')
    expect(res.tags).toEqual(expect.arrayContaining(['设计', '报告']))
  })
})
