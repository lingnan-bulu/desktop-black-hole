import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PlatformAdapter } from '../../src/main/platform'
import { AppDatabase } from '../../src/main/services/db'
import { VaultService, type VaultServiceDeps } from '../../src/main/services/vaultService'
import type { CategoryId, IngestProgress, OperationRecord } from '@shared/types'

const basePlatform: PlatformAdapter = {
  platform: 'darwin',
  isMac: true,
  isWindows: false,
  defaultShortcut: 'Control+Alt+Space',
  shortcutSuggestion: 'Control+Alt+Space',
  vaultFolderLabel: 'Vault',
  defaultVaultRoot: (userDataDir) => path.join(userDataDir, 'Vault'),
  inspectPath: (_absPath, stat) => ({ itemType: stat.isDirectory() ? 'folder' : 'file', shortcutTarget: null }),
  isProtectedPath: () => false,
  isCloudPlaceholder: () => false,
  resolveShortcutTarget: async () => null,
  displayKey: (id) => String(id)
}

const winPlatform: PlatformAdapter = {
  ...basePlatform,
  platform: 'win32',
  isMac: false,
  isWindows: true,
  defaultShortcut: 'Control+Shift+Space'
}

function sha(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

interface TestCtx {
  root: string
  vaultRoot: string
  db: AppDatabase
  svc: VaultService
  progress: IngestProgress[]
  changedCount: () => number
}

let cleanups: Array<{ db: AppDatabase; root: string }> = []

afterEach(() => {
  for (const c of cleanups) {
    try {
      c.db.close()
    } catch {
      // ignore
    }
    try {
      fs.rmSync(c.root, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
  cleanups = []
})

function makeCtx(overrides: Partial<VaultServiceDeps> = {}, platform: PlatformAdapter = basePlatform): TestCtx {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-test-'))
  const vaultRoot = path.join(root, 'Vault')
  fs.mkdirSync(vaultRoot, { recursive: true })
  const db = new AppDatabase(':memory:')
  const progress: IngestProgress[] = []
  let changed = 0
  const svc = new VaultService({
    vaultRoot,
    db,
    platform,
    onProgress: (p) => progress.push(p),
    onChanged: () => {
      changed += 1
    },
    ...overrides
  })
  cleanups.push({ db, root })
  return { root, vaultRoot, db, svc, progress, changedCount: () => changed }
}

function writeAt(absPath: string, content: string): string {
  fs.mkdirSync(path.dirname(absPath), { recursive: true })
  fs.writeFileSync(absPath, content)
  return absPath
}

function listFilesRel(dir: string, base: string = dir): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFilesRel(p, base))
    else out.push(path.relative(base, p))
  }
  return out
}

function exdevOn(sourcePath: string): NonNullable<VaultServiceDeps['renameFn']> {
  return async (from, to) => {
    if (from === sourcePath) {
      throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
    }
    await fsp.rename(from, to)
  }
}

function seedItem(
  db: AppDatabase,
  opts: { id: string; originalPath: string; vaultPath: string; status?: 'pending_commit' | 'archived' }
): void {
  const name = path.basename(opts.originalPath)
  db.insertItem({
    id: opts.id,
    originalPath: opts.originalPath,
    vaultPath: opts.vaultPath,
    originalName: name,
    displayName: name,
    extension: path.extname(name).slice(1) || null,
    itemType: 'file',
    categoryId: 'documents',
    sizeBytes: 1,
    contentHash: null,
    createdAt: 1,
    archivedAt: 1,
    lastOpenedAt: null,
    status: opts.status ?? 'pending_commit',
    classificationBasis: '测试种子',
    tags: []
  })
}

function seedOp(db: AppDatabase, op: Partial<OperationRecord> & Pick<OperationRecord, 'id' | 'operationType' | 'sourcePath' | 'targetPath' | 'state'>): void {
  db.insertOperation({
    itemId: null,
    errorCode: null,
    createdAt: 1,
    updatedAt: 1,
    ...op
  })
}

describe('VaultService ingest (same volume)', () => {
  it('moves a file into the Vault and commits metadata', async () => {
    const ctx = makeCtx()
    const content = 'hello black hole'
    const src = writeAt(path.join(ctx.root, 'Desktop', '2026 预算报告.txt'), content)

    const res = await ctx.svc.ingest(src)
    expect(res.ok).toBe(true)
    const item = res.item
    if (!item) throw new Error('missing item')

    expect(item.categoryId).toBe('documents')
    expect(item.tags).toEqual(expect.arrayContaining(['预算', '报告']))
    expect(item.originalPath).toBe(src)
    expect(item.vaultPath).toBe(path.join(ctx.vaultRoot, 'documents', '2026 预算报告.txt'))
    expect(item.displayName).toBe('2026 预算报告.txt')
    expect(item.contentHash).toBe(sha(content))
    expect(item.status).toBe('archived')
    expect(item.classificationBasis).toContain('.txt')

    expect(fs.existsSync(src)).toBe(false)
    expect(fs.readFileSync(item.vaultPath, 'utf8')).toBe(content)
    expect(ctx.db.listArchivedItems()).toHaveLength(1)
    const ops = ctx.db.listOperations()
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ operationType: 'ingest', state: 'committed', itemId: item.id })
    expect(ctx.progress.some((p) => p.phase === 'done')).toBe(true)
    expect(ctx.changedCount()).toBeGreaterThan(0)
  })

  it('suffixes duplicate names instead of overwriting', async () => {
    const ctx = makeCtx()
    const a = writeAt(path.join(ctx.root, 'Desktop', 'a', 'note.txt'), 'first')
    const b = writeAt(path.join(ctx.root, 'Desktop', 'b', 'note.txt'), 'second')

    const r1 = await ctx.svc.ingest(a)
    const r2 = await ctx.svc.ingest(b)
    expect(r1.ok && r2.ok).toBe(true)
    expect(path.basename(r1.item!.vaultPath)).toBe('note.txt')
    expect(path.basename(r2.item!.vaultPath)).toBe('note (1).txt')
    expect(fs.readFileSync(r1.item!.vaultPath, 'utf8')).toBe('first')
    expect(fs.readFileSync(r2.item!.vaultPath, 'utf8')).toBe('second')
  })

  it('ingests folders recursively and preserves the tree', async () => {
    const ctx = makeCtx()
    const folder = path.join(ctx.root, 'Desktop', '项目资料')
    writeAt(path.join(folder, 'readme.md'), '# hi')
    writeAt(path.join(folder, 'sub', 'data.bin'), '0123456789')

    const res = await ctx.svc.ingest(folder)
    expect(res.ok).toBe(true)
    const item = res.item!
    expect(item.itemType).toBe('folder')
    expect(item.categoryId).toBe('folders')
    expect(item.extension).toBeNull()
    expect(item.sizeBytes).toBe(4 + 10)
    expect(item.contentHash).toBeNull()
    expect(item.vaultPath).toBe(path.join(ctx.vaultRoot, 'folders', '项目资料'))
    expect(fs.existsSync(folder)).toBe(false)
    expect(listFilesRel(item.vaultPath).sort()).toEqual([path.join('sub', 'data.bin'), 'readme.md'].sort())
    expect(path.basename(ctx.db.listOperations()[0].targetPath)).toBe('项目资料')
  })

  it('rejects invalid inputs without touching the source or creating records', async () => {
    const ctx = makeCtx()
    const okFile = writeAt(path.join(ctx.root, 'Desktop', 'keep.txt'), 'keep')

    const missing = await ctx.svc.ingest(path.join(ctx.root, 'Desktop', 'nope.txt'))
    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })

    const link = path.join(ctx.root, 'Desktop', 'link.txt')
    fs.symlinkSync(okFile, link)
    const symlink = await ctx.svc.ingest(link)
    expect(symlink).toMatchObject({ ok: false, error: { code: 'SYMLINK_UNSUPPORTED' } })
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)

    const inVault = writeAt(path.join(ctx.vaultRoot, 'documents', 'inside.txt'), 'inside')
    const already = await ctx.svc.ingest(inVault)
    expect(already).toMatchObject({ ok: false, error: { code: 'ALREADY_IN_VAULT' } })
    expect(fs.existsSync(inVault)).toBe(true)

    const contains = await ctx.svc.ingest(ctx.root)
    expect(contains).toMatchObject({ ok: false, error: { code: 'CONTAINS_VAULT' } })

    const appBundle = path.join(ctx.root, 'Desktop', 'Demo.app')
    fs.mkdirSync(appBundle, { recursive: true })
    writeAt(path.join(appBundle, 'Contents', 'Info.plist'), 'plist')
    const bundleRes = await ctx.svc.ingest(appBundle)
    expect(bundleRes).toMatchObject({ ok: false, error: { code: 'APP_BUNDLE' } })
    expect(fs.existsSync(appBundle)).toBe(true)

    expect(fs.readFileSync(okFile, 'utf8')).toBe('keep')
    expect(ctx.db.listItems()).toHaveLength(0)
    expect(ctx.db.listOperations()).toHaveLength(0)
    expect(listFilesRel(ctx.vaultRoot)).toEqual(['documents/inside.txt'])
  })

  it('rejects protected paths, cloud placeholders and Windows app binaries', async () => {
    const protectedCtx = makeCtx({}, { ...basePlatform, isProtectedPath: (p) => p.endsWith('secret.txt') })
    const secret = writeAt(path.join(protectedCtx.root, 'Desktop', 'secret.txt'), 'x')
    expect(await protectedCtx.svc.ingest(secret)).toMatchObject({ ok: false, error: { code: 'PROTECTED_PATH' } })
    expect(fs.existsSync(secret)).toBe(true)

    const cloudCtx = makeCtx({}, { ...basePlatform, isCloudPlaceholder: () => true })
    const cloud = writeAt(path.join(cloudCtx.root, 'Desktop', 'cloud.txt'), 'x')
    expect(await cloudCtx.svc.ingest(cloud)).toMatchObject({ ok: false, error: { code: 'CLOUD_PLACEHOLDER' } })
    expect(fs.existsSync(cloud)).toBe(true)

    const winCtx = makeCtx({}, winPlatform)
    const exe = writeAt(path.join(winCtx.root, 'Desktop', 'setup.exe'), 'MZ')
    expect(await winCtx.svc.ingest(exe)).toMatchObject({ ok: false, error: { code: 'APP_BUNDLE' } })
    expect(fs.existsSync(exe)).toBe(true)

    const msi = writeAt(path.join(winCtx.root, 'Desktop', 'setup.msi'), 'msi')
    expect(await winCtx.svc.ingest(msi)).toMatchObject({ ok: false, error: { code: 'APP_BUNDLE' } })
    expect(fs.existsSync(msi)).toBe(true)
  })
})

describe('VaultService ingest (cross-volume copy path)', () => {
  it('copies, verifies, commits, then removes the source when rename hits EXDEV', async () => {
    const ctx = makeCtx()
    const content = 'cross volume payload'
    const src = writeAt(path.join(ctx.root, 'Desktop', 'payload.xyz'), content)
    ctx.svc = new VaultService({
      vaultRoot: ctx.vaultRoot,
      db: ctx.db,
      platform: basePlatform,
      renameFn: exdevOn(src),
      onProgress: (p) => ctx.progress.push(p),
      onChanged: () => undefined
    })

    const res = await ctx.svc.ingest(src)
    expect(res.ok).toBe(true)
    const item = res.item!
    expect(item.categoryId).toBe('others')
    expect(item.vaultPath).toBe(path.join(ctx.vaultRoot, 'others', 'payload.xyz'))
    expect(item.contentHash).toBe(sha(content))
    expect(item.status).toBe('archived')
    expect(fs.existsSync(src)).toBe(false)
    expect(fs.readFileSync(item.vaultPath, 'utf8')).toBe(content)
    expect(listFilesRel(ctx.vaultRoot)).toEqual([path.join('others', 'payload.xyz')])
    expect(ctx.db.listOperations()[0].state).toBe('committed')

    const phases = ctx.progress.map((p) => p.phase)
    expect(phases).toEqual(expect.arrayContaining(['preparing', 'copying', 'verifying', 'committing', 'done']))
  })

  it('rolls back when the copy fails with ENOSPC', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'big.bin'), 'data')
    ctx.svc = new VaultService({
      vaultRoot: ctx.vaultRoot,
      db: ctx.db,
      platform: basePlatform,
      renameFn: exdevOn(src),
      copyFileFn: async () => {
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
      },
      onProgress: (p) => ctx.progress.push(p)
    })

    const res = await ctx.svc.ingest(src)
    expect(res.ok).toBe(false)
    expect(res.error?.code).toBe('DISK_FULL')
    expect(fs.readFileSync(src, 'utf8')).toBe('data')
    expect(listFilesRel(ctx.vaultRoot)).toEqual([])
    expect(ctx.db.listItems()).toHaveLength(0)
    expect(ctx.db.listOperations()[0].state).toBe('failed')
    expect(ctx.progress.some((p) => p.phase === 'failed')).toBe(true)
  })

  it('fails before copying when free space is insufficient', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'video.mp4'), 'data')
    let copyCalled = false
    ctx.svc = new VaultService({
      vaultRoot: ctx.vaultRoot,
      db: ctx.db,
      platform: basePlatform,
      renameFn: exdevOn(src),
      freeBytesFn: async () => 0,
      copyFileFn: async () => {
        copyCalled = true
        return { size: 0, hash: '' }
      }
    })

    const res = await ctx.svc.ingest(src)
    expect(res.ok).toBe(false)
    expect(res.error?.code).toBe('DISK_FULL')
    expect(res.error?.message).toContain('源文件未被改动')
    expect(copyCalled).toBe(false)
    expect(fs.existsSync(src)).toBe(true)
    expect(ctx.db.listItems()).toHaveLength(0)
    expect(listFilesRel(ctx.vaultRoot)).toEqual([])
  })

  it('discards the temp copy and keeps the source when verification fails', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'doc.pdf'), 'original content')
    ctx.svc = new VaultService({
      vaultRoot: ctx.vaultRoot,
      db: ctx.db,
      platform: basePlatform,
      renameFn: exdevOn(src),
      copyFileFn: async (_s, dst, onProgress) => {
        await fsp.writeFile(dst, 'corrupted')
        onProgress?.(9, 9)
        return { size: 9, hash: sha('corrupted') }
      }
    })

    const res = await ctx.svc.ingest(src)
    expect(res.ok).toBe(false)
    expect(res.error?.code).toBe('VERIFY_FAILED')
    expect(fs.readFileSync(src, 'utf8')).toBe('original content')
    expect(listFilesRel(ctx.vaultRoot)).toEqual([])
    expect(ctx.db.listItems()).toHaveLength(0)
    expect(ctx.db.listOperations()[0].state).toBe('failed')
  })

  it('rolls back the Vault copy when the source cannot be removed', async () => {
    const ctx = makeCtx()
    const dir = path.join(ctx.root, 'locked')
    const src = writeAt(path.join(dir, 'locked.txt'), 'locked content')
    ctx.svc = new VaultService({
      vaultRoot: ctx.vaultRoot,
      db: ctx.db,
      platform: basePlatform,
      renameFn: exdevOn(src)
    })

    fs.chmodSync(dir, 0o555)
    try {
      const res = await ctx.svc.ingest(src)
      expect(res.ok).toBe(false)
      expect(res.error?.code).toBe('SOURCE_REMOVE_FAILED')
      expect(fs.readFileSync(src, 'utf8')).toBe('locked content')
      expect(listFilesRel(ctx.vaultRoot)).toEqual([])
      expect(ctx.db.listItems()).toHaveLength(0)
      expect(ctx.db.listOperations()[0].state).toBe('failed')
    } finally {
      fs.chmodSync(dir, 0o755)
    }
  })
})

describe('VaultService restore', () => {
  async function ingestOne(ctx: TestCtx, rel = path.join('Desktop', 'report.txt'), content = 'report data') {
    const src = writeAt(path.join(ctx.root, rel), content)
    const res = await ctx.svc.ingest(src)
    if (!res.ok || !res.item) throw new Error('ingest setup failed')
    return { src, item: res.item, content }
  }

  it('restores to the original path and removes the Vault record', async () => {
    const ctx = makeCtx()
    const { src, item, content } = await ingestOne(ctx)
    const before = ctx.changedCount()

    const res = await ctx.svc.restore(item.id, 'original')
    expect(res).toEqual({ status: 'restored', targetPath: src })
    expect(fs.readFileSync(src, 'utf8')).toBe(content)
    expect(fs.existsSync(item.vaultPath)).toBe(false)
    expect(ctx.db.getItem(item.id)).toBeNull()
    expect(ctx.db.listArchivedItems()).toEqual([])
    const restoreOp = ctx.db.listOperations().find((o) => o.operationType === 'restore')
    expect(restoreOp?.state).toBe('committed')
    expect(ctx.changedCount()).toBeGreaterThan(before)
  })

  it('reports a conflict, then restores as a renamed copy when asked', async () => {
    const ctx = makeCtx()
    const { src, item } = await ingestOne(ctx)
    fs.writeFileSync(src, 'newer file at original location')

    const conflict = await ctx.svc.restore(item.id, 'original')
    expect(conflict).toEqual({ status: 'conflict', targetPath: src })
    expect(fs.readFileSync(src, 'utf8')).toBe('newer file at original location')
    expect(fs.existsSync(item.vaultPath)).toBe(true)
    expect(ctx.db.getItem(item.id)).not.toBeNull()

    const copyRes = await ctx.svc.restore(item.id, 'copy')
    const copyTarget = path.join(path.dirname(src), 'report (恢复).txt')
    expect(copyRes).toEqual({ status: 'restored', targetPath: copyTarget })
    expect(fs.readFileSync(copyTarget, 'utf8')).toBe('report data')
    expect(fs.readFileSync(src, 'utf8')).toBe('newer file at original location')
    expect(fs.existsSync(item.vaultPath)).toBe(false)
    expect(ctx.db.getItem(item.id)).toBeNull()
  })

  it('asks for a new location when original folders are gone', async () => {
    const ctx = makeCtx()
    const { src, item } = await ingestOne(ctx, path.join('FolderA', 'inner.txt'), 'inner data')
    fs.rmSync(path.dirname(src), { recursive: true, force: true })

    const original = await ctx.svc.restore(item.id, 'original')
    expect(original).toMatchObject({ status: 'error', error: { code: 'ORIGINAL_DIR_MISSING' } })
    const copy = await ctx.svc.restore(item.id, 'copy')
    expect(copy).toMatchObject({ status: 'error', error: { code: 'ORIGINAL_DIR_MISSING' } })
    expect(ctx.db.getItem(item.id)).not.toBeNull()

    const missingDir = path.join(ctx.root, 'DoesNotExist')
    const badTarget = await ctx.svc.restore(item.id, 'newLocation', missingDir)
    expect(badTarget).toMatchObject({ status: 'error', error: { code: 'NO_TARGET_DIR' } })

    const dest = path.join(ctx.root, 'Restored')
    fs.mkdirSync(dest, { recursive: true })
    const res = await ctx.svc.restore(item.id, 'newLocation', dest)
    expect(res).toEqual({ status: 'restored', targetPath: path.join(dest, 'inner.txt') })
    expect(fs.readFileSync(path.join(dest, 'inner.txt'), 'utf8')).toBe('inner data')
    expect(ctx.db.getItem(item.id)).toBeNull()
  })

  it('reports a conflict for an occupied new location without overwriting', async () => {
    const ctx = makeCtx()
    const { item } = await ingestOne(ctx)
    const dest = path.join(ctx.root, 'Restored')
    writeAt(path.join(dest, 'report.txt'), 'occupied')

    const res = await ctx.svc.restore(item.id, 'newLocation', dest)
    expect(res).toEqual({ status: 'conflict', targetPath: path.join(dest, 'report.txt') })
    expect(fs.readFileSync(path.join(dest, 'report.txt'), 'utf8')).toBe('occupied')
    expect(fs.existsSync(item.vaultPath)).toBe(true)
    expect(ctx.db.getItem(item.id)).not.toBeNull()

    fs.rmSync(path.join(dest, 'report.txt'))
    const retry = await ctx.svc.restore(item.id, 'newLocation', dest)
    expect(retry.status).toBe('restored')
  })

  it('marks the item needs_recovery when the Vault file is missing', async () => {
    const ctx = makeCtx()
    const { item } = await ingestOne(ctx)
    fs.rmSync(item.vaultPath)

    const res = await ctx.svc.restore(item.id, 'original')
    expect(res).toMatchObject({ status: 'error', error: { code: 'VAULT_FILE_MISSING' } })
    expect(ctx.db.getItem(item.id)?.status).toBe('needs_recovery')
  })
})

describe('VaultService reclassify, tags, trash and migration', () => {
  it('moves the file between category folders and updates the record', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'photo.png'), 'pngdata')
    const ingestRes = await ctx.svc.ingest(src)
    const item = ingestRes.item!
    expect(item.categoryId).toBe('images')

    const res = await ctx.svc.changeCategory(item.id, 'archives')
    expect(res.ok).toBe(true)
    expect(res.item?.categoryId).toBe('archives')
    expect(res.item?.vaultPath).toBe(path.join(ctx.vaultRoot, 'archives', 'photo.png'))
    expect(fs.existsSync(item.vaultPath)).toBe(false)
    expect(fs.readFileSync(res.item!.vaultPath, 'utf8')).toBe('pngdata')
    const op = ctx.db.listOperations().find((o) => o.operationType === 'reclassify')
    expect(op?.state).toBe('committed')

    // same category is a no-op
    const opCount = ctx.db.listOperations().length
    const same = await ctx.svc.changeCategory(item.id, 'archives')
    expect(same.ok).toBe(true)
    expect(ctx.db.listOperations()).toHaveLength(opCount)

    const invalid = await ctx.svc.changeCategory(item.id, 'nope' as CategoryId)
    expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_CATEGORY' } })
    const missing = await ctx.svc.changeCategory('item_missing', 'documents')
    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
  })

  it('normalizes tags and records last-opened timestamps', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'note.txt'), 'note')
    const item = (await ctx.svc.ingest(src)).item!

    const updated = ctx.svc.updateTags(item.id, [' a ', 'a', 'b', '', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm'])
    expect(updated?.tags).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'])

    const opened = ctx.svc.markOpened(item.id)
    expect(opened?.lastOpenedAt).toBeTypeOf('number')
    expect(ctx.db.getItem(item.id)?.lastOpenedAt).toBe(opened?.lastOpenedAt)
  })

  it('moves items to the system trash only via the trash callback, with rollback on failure', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'trash-me.txt'), 'trash')
    const item = (await ctx.svc.ingest(src)).item!

    const unavailable = await ctx.svc.trashItem(item.id)
    expect(unavailable).toMatchObject({ ok: false, error: { code: 'TRASH_UNAVAILABLE' } })
    expect(ctx.db.getItem(item.id)).not.toBeNull()

    ctx.svc.setTrashFn(async () => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
    })
    const failed = await ctx.svc.trashItem(item.id)
    expect(failed).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    expect(ctx.db.getItem(item.id)?.status).toBe('archived')
    expect(fs.existsSync(item.vaultPath)).toBe(true)
    expect(ctx.db.listOperations().find((o) => o.operationType === 'trash')?.state).toBe('failed')

    const trashed: string[] = []
    ctx.svc.setTrashFn(async (p) => {
      trashed.push(p)
      await fsp.rm(p, { recursive: true, force: true })
    })
    const ok = await ctx.svc.trashItem(item.id)
    expect(ok).toEqual({ ok: true })
    expect(trashed).toEqual([item.vaultPath])
    expect(ctx.db.getItem(item.id)).toBeNull()
    expect(fs.existsSync(item.vaultPath)).toBe(false)
    expect(
      ctx.db
        .listOperations()
        .filter((o) => o.operationType === 'trash')
        .map((o) => o.state)
        .sort()
    ).toEqual(['committed', 'failed'])
  })

  it('migrates the Vault to a new empty location and rewrites item paths', async () => {
    const ctx = makeCtx()
    const a = writeAt(path.join(ctx.root, 'Desktop', 'a.txt'), 'aaa')
    const b = writeAt(path.join(ctx.root, 'Desktop', 'pic.png'), 'png')
    const itemA = (await ctx.svc.ingest(a)).item!
    const itemB = (await ctx.svc.ingest(b)).item!

    const busyRoot = path.join(ctx.root, 'Busy')
    writeAt(path.join(busyRoot, 'occupied.txt'), 'x')
    const busyRes = await ctx.svc.migrateVault(busyRoot)
    expect(busyRes).toMatchObject({ ok: false, error: { code: 'TARGET_NOT_EMPTY' } })
    expect(ctx.svc.getVaultRoot()).toBe(ctx.vaultRoot)

    const nestedRes = await ctx.svc.migrateVault(path.join(ctx.vaultRoot, 'Inner'))
    expect(nestedRes).toMatchObject({ ok: false, error: { code: 'INVALID_VAULT_LOCATION' } })

    const newRoot = path.join(ctx.root, 'NewVault')
    const res = await ctx.svc.migrateVault(newRoot)
    expect(res).toEqual({ ok: true, vaultRoot: newRoot })
    expect(ctx.svc.getVaultRoot()).toBe(newRoot)
    expect(fs.existsSync(ctx.vaultRoot)).toBe(false)
    for (const item of [itemA, itemB]) {
      const updated = ctx.db.getItem(item.id)!
      expect(updated.vaultPath.startsWith(newRoot + path.sep)).toBe(true)
      expect(fs.existsSync(updated.vaultPath)).toBe(true)
    }
    expect(fs.readFileSync(ctx.db.getItem(itemA.id)!.vaultPath, 'utf8')).toBe('aaa')
  })
})

describe('VaultService crash recovery', () => {
  it('commits an ingest that already reached the target (source_removing, source gone)', async () => {
    const ctx = makeCtx()
    const src = path.join(ctx.root, 'Desktop', 'done.txt')
    const target = writeAt(path.join(ctx.vaultRoot, 'documents', 'done.txt'), 'done')
    seedItem(ctx.db, { id: 'item-1', originalPath: src, vaultPath: target, status: 'pending_commit' })
    seedOp(ctx.db, { id: 'op-1', itemId: 'item-1', operationType: 'ingest', sourcePath: src, targetPath: target, state: 'source_removing' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report).toEqual({ recovered: 1, failed: 0, needsReview: [] })
    expect(ctx.db.getItem('item-1')?.status).toBe('archived')
    expect(ctx.db.getOperation('op-1')?.state).toBe('committed')
    expect(fs.readFileSync(target, 'utf8')).toBe('done')

    const second = await ctx.svc.recoverPendingOperations()
    expect(second).toEqual({ recovered: 0, failed: 0, needsReview: [] })
  })

  it('finishes a copy that already produced an identical target and removes the source', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'copied.txt'), 'same bytes')
    const target = writeAt(path.join(ctx.vaultRoot, 'documents', 'copied.txt'), 'same bytes')
    seedItem(ctx.db, { id: 'item-2', originalPath: src, vaultPath: target, status: 'pending_commit' })
    seedOp(ctx.db, { id: 'op-2', itemId: 'item-2', operationType: 'ingest', sourcePath: src, targetPath: target, state: 'copying' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.recovered).toBe(1)
    expect(report.needsReview).toEqual([])
    expect(fs.existsSync(src)).toBe(false)
    expect(ctx.db.getItem('item-2')?.status).toBe('archived')
    expect(ctx.db.getOperation('op-2')?.state).toBe('committed')
  })

  it('rolls back an ingest that never produced a target', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'pending.txt'), 'still here')
    const target = path.join(ctx.vaultRoot, 'documents', 'pending.txt')
    seedOp(ctx.db, { id: 'op-3', operationType: 'ingest', sourcePath: src, targetPath: target, state: 'pending' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report).toEqual({ recovered: 0, failed: 1, needsReview: [] })
    expect(ctx.db.getOperation('op-3')).toMatchObject({ state: 'failed', errorCode: 'RECOVERED_ROLLBACK' })
    expect(fs.readFileSync(src, 'utf8')).toBe('still here')
    expect(fs.existsSync(target)).toBe(false)
    expect(ctx.db.listItems()).toHaveLength(0)
  })

  it('asks for review when source and target both exist for a pending ingest', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'both.txt'), 'source copy')
    const target = writeAt(path.join(ctx.vaultRoot, 'documents', 'both.txt'), 'target copy')
    seedItem(ctx.db, { id: 'item-4', originalPath: src, vaultPath: target })
    seedOp(ctx.db, { id: 'op-4', itemId: 'item-4', operationType: 'ingest', sourcePath: src, targetPath: target, state: 'pending' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.needsReview).toHaveLength(1)
    expect(report.needsReview[0].opId).toBe('op-4')
    expect(report.failed).toBe(0)
    expect(ctx.db.getOperation('op-4')).toMatchObject({ state: 'needs_recovery', errorCode: 'NEEDS_REVIEW' })
    expect(ctx.db.getItem('item-4')?.status).toBe('needs_recovery')
    expect(fs.existsSync(src) && fs.existsSync(target)).toBe(true)
  })

  it('asks for review when a copying target does not match the source', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'mismatch.txt'), 'source copy')
    const target = writeAt(path.join(ctx.vaultRoot, 'documents', 'mismatch.txt'), 'different bytes')
    seedItem(ctx.db, { id: 'item-5', originalPath: src, vaultPath: target })
    seedOp(ctx.db, { id: 'op-5', itemId: 'item-5', operationType: 'ingest', sourcePath: src, targetPath: target, state: 'copying' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.needsReview).toHaveLength(1)
    expect(report.needsReview[0].message).toContain('校验')
    expect(ctx.db.getItem('item-5')?.status).toBe('needs_recovery')
  })

  it('rolls back a mismatched target when removing the source had started', async () => {
    const ctx = makeCtx()
    const src = writeAt(path.join(ctx.root, 'Desktop', 'rolled.txt'), 'newer source')
    const target = writeAt(path.join(ctx.vaultRoot, 'documents', 'rolled.txt'), 'stale target')
    seedItem(ctx.db, { id: 'item-6', originalPath: src, vaultPath: target })
    seedOp(ctx.db, { id: 'op-6', itemId: 'item-6', operationType: 'ingest', sourcePath: src, targetPath: target, state: 'source_removing' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report).toEqual({ recovered: 0, failed: 1, needsReview: [] })
    expect(fs.existsSync(src)).toBe(true)
    expect(fs.existsSync(target)).toBe(false)
    expect(ctx.db.getItem('item-6')).toBeNull()
    expect(ctx.db.getOperation('op-6')?.state).toBe('failed')
  })

  it('finishes a restore that left an identical copy at the original path', async () => {
    const ctx = makeCtx()
    const vaultFile = writeAt(path.join(ctx.vaultRoot, 'documents', 'restored.txt'), 'restored bytes')
    const original = writeAt(path.join(ctx.root, 'Desktop', 'restored.txt'), 'restored bytes')
    seedItem(ctx.db, { id: 'item-r1', originalPath: original, vaultPath: vaultFile, status: 'archived' })
    seedOp(ctx.db, { id: 'op-r1', itemId: 'item-r1', operationType: 'restore', sourcePath: vaultFile, targetPath: original, state: 'pending' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report).toEqual({ recovered: 1, failed: 0, needsReview: [] })
    expect(fs.existsSync(vaultFile)).toBe(false)
    expect(fs.readFileSync(original, 'utf8')).toBe('restored bytes')
    expect(ctx.db.getItem('item-r1')).toBeNull()
    expect(ctx.db.getOperation('op-r1')?.state).toBe('committed')
  })

  it('rolls back a restore that never reached the original path', async () => {
    const ctx = makeCtx()
    const vaultFile = writeAt(path.join(ctx.vaultRoot, 'documents', 'kept.txt'), 'kept')
    const original = path.join(ctx.root, 'Desktop', 'kept.txt')
    seedItem(ctx.db, { id: 'item-r2', originalPath: original, vaultPath: vaultFile, status: 'archived' })
    seedOp(ctx.db, { id: 'op-r2', itemId: 'item-r2', operationType: 'restore', sourcePath: vaultFile, targetPath: original, state: 'copying' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report).toEqual({ recovered: 0, failed: 1, needsReview: [] })
    expect(fs.existsSync(vaultFile)).toBe(true)
    expect(ctx.db.getItem('item-r2')).not.toBeNull()
    expect(ctx.db.getOperation('op-r2')?.state).toBe('failed')
  })

  it('finalizes a restore once the original path exists and Vault source is gone', async () => {
    const ctx = makeCtx()
    const vaultFile = path.join(ctx.vaultRoot, 'documents', 'gone.txt')
    const original = writeAt(path.join(ctx.root, 'Desktop', 'gone.txt'), 'final')
    seedItem(ctx.db, { id: 'item-r3', originalPath: original, vaultPath: vaultFile, status: 'archived' })
    seedOp(ctx.db, { id: 'op-r3', itemId: 'item-r3', operationType: 'restore', sourcePath: vaultFile, targetPath: original, state: 'source_removing' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.recovered).toBe(1)
    expect(ctx.db.getItem('item-r3')).toBeNull()
    expect(ctx.db.getOperation('op-r3')?.state).toBe('committed')
  })

  it('asks for review when a restore copy differs from the Vault file', async () => {
    const ctx = makeCtx()
    const vaultFile = writeAt(path.join(ctx.vaultRoot, 'documents', 'diff.txt'), 'vault bytes')
    const original = writeAt(path.join(ctx.root, 'Desktop', 'diff.txt'), 'different')
    seedItem(ctx.db, { id: 'item-r4', originalPath: original, vaultPath: vaultFile, status: 'archived' })
    seedOp(ctx.db, { id: 'op-r4', itemId: 'item-r4', operationType: 'restore', sourcePath: vaultFile, targetPath: original, state: 'source_removing' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.needsReview).toHaveLength(1)
    expect(ctx.db.getItem('item-r4')?.status).toBe('needs_recovery')
    expect(fs.existsSync(vaultFile) && fs.existsSync(original)).toBe(true)
  })

  it('completes or rolls back interrupted reclassify operations', async () => {
    const ctx = makeCtx()
    const oldPath = path.join(ctx.vaultRoot, 'documents', 'pic.png')
    const newPath = writeAt(path.join(ctx.vaultRoot, 'images', 'pic.png'), 'img')
    seedItem(ctx.db, { id: 'item-c1', originalPath: path.join(ctx.root, 'Desktop', 'pic.png'), vaultPath: oldPath, status: 'archived' })
    seedOp(ctx.db, { id: 'op-c1', itemId: 'item-c1', operationType: 'reclassify', sourcePath: oldPath, targetPath: newPath, state: 'pending' })

    const keepPath = path.join(ctx.vaultRoot, 'documents', 'stay.txt')
    writeAt(keepPath, 'stay')
    seedItem(ctx.db, { id: 'item-c2', originalPath: path.join(ctx.root, 'Desktop', 'stay.txt'), vaultPath: keepPath, status: 'archived' })
    seedOp(ctx.db, {
      id: 'op-c2',
      itemId: 'item-c2',
      operationType: 'reclassify',
      sourcePath: keepPath,
      targetPath: path.join(ctx.vaultRoot, 'videos', 'stay.txt'),
      state: 'pending'
    })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.recovered).toBe(1)
    expect(report.failed).toBe(1)
    expect(report.needsReview).toEqual([])
    expect(ctx.db.getItem('item-c1')).toMatchObject({ categoryId: 'images', vaultPath: newPath })
    expect(ctx.db.getOperation('op-c1')?.state).toBe('committed')
    expect(ctx.db.getItem('item-c2')).toMatchObject({ categoryId: 'documents', vaultPath: keepPath })
    expect(ctx.db.getOperation('op-c2')?.state).toBe('failed')
  })

  it('completes or rolls back interrupted trash operations', async () => {
    const ctx = makeCtx()
    const goneFile = path.join(ctx.vaultRoot, 'documents', 'trashed.txt')
    seedItem(ctx.db, { id: 'item-t1', originalPath: path.join(ctx.root, 'Desktop', 'trashed.txt'), vaultPath: goneFile, status: 'archived' })
    seedOp(ctx.db, { id: 'op-t1', itemId: 'item-t1', operationType: 'trash', sourcePath: goneFile, targetPath: '', state: 'pending' })

    const keptFile = writeAt(path.join(ctx.vaultRoot, 'documents', 'kept.txt'), 'kept')
    seedItem(ctx.db, { id: 'item-t2', originalPath: path.join(ctx.root, 'Desktop', 'kept.txt'), vaultPath: keptFile, status: 'archived' })
    seedOp(ctx.db, { id: 'op-t2', itemId: 'item-t2', operationType: 'trash', sourcePath: keptFile, targetPath: '', state: 'pending' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.recovered).toBe(1)
    expect(report.failed).toBe(1)
    expect(ctx.db.getItem('item-t1')).toBeNull()
    expect(ctx.db.getOperation('op-t1')?.state).toBe('committed')
    expect(ctx.db.getItem('item-t2')).not.toBeNull()
    expect(ctx.db.getOperation('op-t2')?.state).toBe('failed')
  })

  it('resolves orphaned pending_commit items without operations', async () => {
    const ctx = makeCtx()
    const onlyVault = writeAt(path.join(ctx.vaultRoot, 'documents', 'orphan-ok.txt'), 'vault')
    seedItem(ctx.db, {
      id: 'item-o1',
      originalPath: path.join(ctx.root, 'Desktop', 'orphan-ok.txt'),
      vaultPath: onlyVault,
      status: 'pending_commit'
    })
    const bothSrc = writeAt(path.join(ctx.root, 'Desktop', 'orphan-both.txt'), 'src')
    const bothVault = writeAt(path.join(ctx.vaultRoot, 'documents', 'orphan-both.txt'), 'vault')
    seedItem(ctx.db, { id: 'item-o2', originalPath: bothSrc, vaultPath: bothVault, status: 'pending_commit' })

    const report = await ctx.svc.recoverPendingOperations()
    expect(report.recovered).toBe(1)
    expect(report.needsReview).toHaveLength(1)
    expect(report.needsReview[0].message).toContain('未提交')
    expect(ctx.db.getItem('item-o1')?.status).toBe('archived')
    expect(ctx.db.getItem('item-o2')?.status).toBe('needs_recovery')
    expect(fs.existsSync(bothSrc) && fs.existsSync(bothVault)).toBe(true)
  })
})
