import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { CATEGORY_MAP } from '@shared/categories'
import type {
  CategoryId,
  ErrorInfo,
  IngestItemResult,
  IngestPhase,
  IngestProgress,
  ItemType,
  RecoveryReport,
  RestoreMode,
  RestoreResult,
  VaultItem
} from '@shared/types'
import type { AppDatabase, NewItemRecord } from './db'
import type { PlatformAdapter } from '../platform'
import { classify, getExtension } from './classifier'
import {
  copyFileWithHash,
  copyTreeWithHash,
  computePathSize,
  freeBytes,
  hashFile,
  isSameDevice,
  mapFileError,
  newId,
  pathExists,
  removePath,
  uniquePath,
  verifyTree,
  type PathHash,
  type TreeHashResult
} from './fsOps'

// 256MB 内计算内容哈希；超出只记录大小，避免归档超大文件时长时间卡在读盘
const HASH_LIMIT_BYTES = 256 * 1024 * 1024

export interface VaultServiceDeps {
  vaultRoot: string
  db: AppDatabase
  platform: PlatformAdapter
  now?: () => number
  freeBytesFn?: (dir: string) => Promise<number>
  renameFn?: (from: string, to: string) => Promise<void>
  copyFileFn?: (src: string, dst: string, onProgress?: (copied: number, total: number) => void) => Promise<PathHash>
  copyTreeFn?: (src: string, dst: string, onProgress?: (copied: number, total: number) => void) => Promise<TreeHashResult>
  onProgress?: (p: IngestProgress) => void
  onChanged?: () => void
  trashFn?: (absPath: string) => Promise<void>
}

export interface ReclassifyResult {
  ok: boolean
  item?: VaultItem
  error?: ErrorInfo
}

export interface TrashResult {
  ok: boolean
  error?: ErrorInfo
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function fail(code: string, message: string): ErrorInfo {
  return { code, message }
}

export class VaultService {
  private deps: VaultServiceDeps
  private db: AppDatabase
  private vaultRoot: string
  private active = new Set<string>()
  private now: () => number
  private freeBytesFn: (dir: string) => Promise<number>
  private renameFn: (from: string, to: string) => Promise<void>
  private copyFileFn: (src: string, dst: string, onProgress?: (copied: number, total: number) => void) => Promise<PathHash>
  private copyTreeFn: NonNullable<VaultServiceDeps['copyTreeFn']>
  private trashFn?: (absPath: string) => Promise<void>

  constructor(deps: VaultServiceDeps) {
    this.deps = deps
    this.db = deps.db
    this.vaultRoot = path.resolve(deps.vaultRoot)
    this.now = deps.now ?? (() => Date.now())
    this.freeBytesFn = deps.freeBytesFn ?? freeBytes
    this.renameFn = deps.renameFn ?? ((from, to) => fsp.rename(from, to))
    this.copyFileFn = deps.copyFileFn ?? copyFileWithHash
    this.copyTreeFn = deps.copyTreeFn ?? copyTreeWithHash
    this.trashFn = deps.trashFn
  }

  getVaultRoot(): string {
    return this.vaultRoot
  }

  setTrashFn(fn: (absPath: string) => Promise<void>): void {
    this.trashFn = fn
  }

  get activeCount(): number {
    return this.active.size
  }

  isBusy(): boolean {
    return this.active.size > 0
  }

  private emit(progress: IngestProgress): void {
    this.deps.onProgress?.(progress)
  }

  private notifyChanged(): void {
    this.deps.onChanged?.()
  }

  async ensureVaultDir(): Promise<void> {
    await fsp.mkdir(this.vaultRoot, { recursive: true })
  }

  // =====================================================================
  // Ingest
  // =====================================================================
  async ingest(sourcePath: string): Promise<IngestItemResult> {
    const opId = newId('op')
    const itemId = newId('item')
    this.active.add(opId)
    try {
      return await this.ingestWithIds(sourcePath, opId, itemId)
    } finally {
      this.active.delete(opId)
    }
  }

  private async ingestWithIds(rawSourcePath: string, opId: string, itemId: string): Promise<IngestItemResult> {
    const sourcePath = path.resolve(rawSourcePath)
    const baseName = path.basename(sourcePath)
    const failIngest = (error: ErrorInfo, opIdForLog?: string): IngestItemResult => {
      if (opIdForLog) this.dbFail(opIdForLog, error.code)
      this.emit({ opId, sourcePath, phase: 'failed', percent: 100 })
      return { sourcePath, ok: false, error }
    }

    this.emit({ opId, sourcePath, phase: 'preparing', percent: 0 })

    let st: Awaited<ReturnType<typeof fsp.lstat>>
    try {
      st = await fsp.lstat(sourcePath)
    } catch {
      return failIngest(fail('NOT_FOUND', `找不到要收纳的文件：${baseName}`))
    }

    if (st.isSymbolicLink()) {
      return failIngest(fail('SYMLINK_UNSUPPORTED', '符号链接无法安全归档，已跳过'))
    }
    if (!st.isFile() && !st.isDirectory()) {
      return failIngest(fail('UNSUPPORTED_TYPE', '仅支持收纳普通文件、文件夹和快捷方式'))
    }
    if (isInside(sourcePath, this.vaultRoot)) {
      return failIngest(fail('ALREADY_IN_VAULT', '该对象已位于 Vault 中'))
    }
    if (isInside(this.vaultRoot, sourcePath)) {
      return failIngest(fail('CONTAINS_VAULT', '不能收纳包含 Vault 的目录'))
    }
    if (this.deps.platform.isProtectedPath(sourcePath)) {
      return failIngest(fail('PROTECTED_PATH', '系统目录、应用程序本体或云盘同步根目录不支持收纳'))
    }
    if (this.deps.platform.isCloudPlaceholder(sourcePath)) {
      return failIngest(fail('CLOUD_PLACEHOLDER', '云盘占位文件尚未下载到本地，无法归档'))
    }
    const lowerName = baseName.toLowerCase()
    if (this.deps.platform.isMac && st.isDirectory() && lowerName.endsWith('.app')) {
      return failIngest(fail('APP_BUNDLE', '不移动应用程序本体，请拖入它的快捷方式或别名'))
    }
    if (this.deps.platform.isWindows && st.isFile() && (lowerName.endsWith('.exe') || lowerName.endsWith('.msi'))) {
      return failIngest(fail('APP_BUNDLE', '不移动应用程序本体，请拖入它的快捷方式'))
    }
    try {
      await fsp.access(sourcePath, fsp.constants.R_OK)
    } catch {
      return failIngest(fail('PERMISSION_DENIED', `没有读取权限：${baseName}`))
    }

    const inspected = this.deps.platform.inspectPath(sourcePath, st)
    const itemType: ItemType = inspected.itemType
    const extension = itemType === 'folder' ? null : getExtension(baseName)
    const classification = classify({ name: baseName, extension, itemType })
    let shortcutTarget: string | null = inspected.shortcutTarget
    if ((itemType === 'shortcut' || itemType === 'alias') && !shortcutTarget) {
      shortcutTarget = await this.deps.platform.resolveShortcutTarget(sourcePath)
    }

    let sizeBytes: number
    try {
      sizeBytes = st.isDirectory() ? await computePathSize(sourcePath) : st.size
    } catch (err) {
      return failIngest(mapFileError(err, baseName))
    }

    const vaultDir = path.join(this.vaultRoot, classification.categoryId)
    try {
      await fsp.mkdir(vaultDir, { recursive: true })
    } catch (err) {
      return failIngest(mapFileError(err, vaultDir))
    }
    const targetPath = await uniquePath(vaultDir, baseName, st.isDirectory())

    let contentHash: string | null = null
    if (st.isFile() && st.size <= HASH_LIMIT_BYTES) {
      try {
        contentHash = (await hashFile(sourcePath)).hash
      } catch {
        contentHash = null
      }
    }

    const createdAt = Math.round(st.birthtimeMs || st.ctimeMs || this.now())
    const record: NewItemRecord = {
      id: itemId,
      originalPath: sourcePath,
      vaultPath: targetPath,
      originalName: baseName,
      displayName: baseName,
      extension,
      itemType,
      categoryId: classification.categoryId,
      sizeBytes,
      contentHash,
      createdAt,
      archivedAt: this.now(),
      lastOpenedAt: null,
      status: 'archived',
      classificationBasis: `${classification.basis}${classification.confident ? '' : '（待确认）'}`,
      shortcutTarget,
      tags: classification.tags
    }

    this.db.insertOperation({
      id: opId,
      itemId,
      operationType: 'ingest',
      sourcePath,
      targetPath,
      state: 'pending',
      errorCode: null,
      createdAt: this.now(),
      updatedAt: this.now()
    })

    // 1) 同卷优先原子 rename
    let needCopy = false
    let sameDevice = false
    try {
      sameDevice = await isSameDevice(sourcePath, targetPath)
    } catch {
      sameDevice = false
    }
    if (sameDevice) {
      try {
        await this.renameFn(sourcePath, targetPath)
        return await this.finalizeRenamedIngest(opId, record, sourcePath, targetPath)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EXDEV') {
          needCopy = true
        } else {
          const mapped = mapFileError(err, baseName)
          return failIngest(mapped, opId)
        }
      }
    } else {
      needCopy = true
    }

    if (needCopy) {
      return this.ingestByCopy(opId, record, st.isDirectory(), st.size, baseName)
    }
    return failIngest(fail('IO_ERROR', '无法归档该文件'), opId)
  }

  private dbFail(opId: string, errorCode: string): void {
    try {
      this.db.updateOperation(opId, 'failed', errorCode, this.now())
    } catch {
      // 日志层面失败不阻塞用户反馈
    }
  }

  private async finalizeRenamedIngest(
    opId: string,
    record: NewItemRecord,
    sourcePath: string,
    targetPath: string
  ): Promise<IngestItemResult> {
    try {
      const item = this.db.db.transaction(() => {
        const created = this.db.insertItem(record)
        this.db.updateOperation(opId, 'committed', null, this.now())
        return created
      })()
      this.emit({ opId, sourcePath, targetPath, phase: 'done', percent: 100 })
      this.notifyChanged()
      return { sourcePath, ok: true, item }
    } catch (dbErr) {
      // 文件已移动但数据库提交失败：尝试回滚文件
      let rollbackOk = true
      try {
        await this.renameFn(targetPath, sourcePath)
      } catch {
        rollbackOk = false
      }
      if (rollbackOk) {
        this.dbFail(opId, 'DB_ERROR')
        return {
          sourcePath,
          ok: false,
          error: fail('DB_ERROR', `写入归档记录失败，已还原文件：${(dbErr as Error).message}`)
        }
      }
      try {
        this.db.setItemStatus(record.id, 'needs_recovery')
        this.db.updateOperation(opId, 'needs_recovery', 'ROLLBACK_FAILED', this.now())
      } catch {
        // ignore
      }
      return {
        sourcePath,
        ok: false,
        error: fail('NEEDS_RECOVERY', '写入归档记录失败且无法还原文件，已保留 Vault 副本，重启后可恢复')
      }
    }
  }

  private async ingestByCopy(
    opId: string,
    record: NewItemRecord,
    isDirectory: boolean,
    sourceSize: number,
    displayLabel: string
  ): Promise<IngestItemResult> {
    const sourcePath = record.originalPath
    const targetPath = record.vaultPath
    const vaultDir = path.dirname(targetPath)
    const emit = (phase: IngestPhase, percent: number): void => {
      this.emit({ opId, sourcePath, targetPath, phase, percent })
    }
    const failCopy = async (error: ErrorInfo, cleanupTemp?: string, rollbackTarget?: string): Promise<IngestItemResult> => {
      if (cleanupTemp) await removePath(cleanupTemp).catch(() => undefined)
      if (rollbackTarget) await removePath(rollbackTarget).catch(() => undefined)
      this.dbFail(opId, error.code)
      emit('failed', 100)
      return { sourcePath, ok: false, error }
    }

    // 磁盘空间预检查
    const required = sourceSize * 1.05 + 1024 * 1024
    try {
      const free = await this.freeBytesFn(vaultDir)
      if (free < required) {
        return failCopy(fail('DISK_FULL', `目标磁盘空间不足：需要约 ${Math.ceil(required / 1048576)}MB，可用 ${Math.floor(free / 1048576)}MB，源文件未被改动`))
      }
    } catch {
      // 无法获取空间信息时继续，后续 ENOSPC 会兜底
    }

    const tempPath = `${targetPath}.bhtmp-${opId}`
    this.db.updateOperation(opId, 'copying', null, this.now())
    emit('copying', 1)

    let lastPercent = 0
    let lastEmitAt = 0
    const onProgress = (copied: number, total: number): void => {
      if (isDirectory) return
      const percent = total > 0 ? Math.min(84, Math.max(1, Math.round((copied / total) * 84))) : 50
      const t = Date.now()
      if (percent !== lastPercent && (percent >= lastPercent + 2 || t - lastEmitAt > 120)) {
        lastPercent = percent
        lastEmitAt = t
        emit('copying', percent)
      }
    }

    try {
      if (isDirectory) {
        emit('copying', 40)
        await this.copyTreeFn(sourcePath, tempPath, onProgress)
      } else {
        await this.copyFileFn(sourcePath, tempPath, onProgress)
      }
    } catch (err) {
      const mapped = mapFileError(err, displayLabel)
      return failCopy(mapped, tempPath)
    }

    // 校验：大小 + 哈希
    this.db.updateOperation(opId, 'verifying', null, this.now())
    emit('verifying', 88)
    try {
      let verified: boolean
      if (isDirectory) {
        verified = await verifyTree(sourcePath, tempPath)
      } else {
        const [srcHash, dstHash] = await Promise.all([hashFile(sourcePath), hashFile(tempPath)])
        verified = srcHash.size === dstHash.size && srcHash.hash === dstHash.hash
      }
      if (!verified) {
        return failCopy(fail('VERIFY_FAILED', `归档副本校验失败，源文件已保留：${displayLabel}`), tempPath)
      }
    } catch (err) {
      return failCopy(fail('VERIFY_FAILED', `校验归档副本时出错，源文件已保留：${mapFileError(err).message}`), tempPath)
    }

    // 临时文件原子转正为目标文件
    try {
      await this.renameFn(tempPath, targetPath)
    } catch (err) {
      return failCopy(mapFileError(err, displayLabel), tempPath)
    }

    // 数据库写入待提交状态（此时源文件仍在原处）
    record.status = 'pending_commit'
    try {
      this.db.db.transaction(() => {
        this.db.insertItem(record)
        this.db.updateOperation(opId, 'source_removing', null, this.now())
      })()
    } catch (err) {
      return failCopy(
        fail('DB_ERROR', `写入归档记录失败，已保留源文件：${(err as Error).message}`),
        undefined,
        targetPath
      )
    }
    emit('committing', 96)

    // 删除源文件（跨卷事务的最后一步）
    try {
      await removePath(sourcePath)
    } catch (err) {
      // 回滚：删除 Vault 副本并撤销 DB 记录，保证源文件完整
      let rollbackOk = true
      try {
        await removePath(targetPath)
      } catch {
        rollbackOk = false
      }
      if (rollbackOk) {
        this.db.deleteItem(record.id)
        this.dbFail(opId, 'SOURCE_REMOVE_FAILED')
        emit('failed', 100)
        return {
          sourcePath,
          ok: false,
          error: fail('SOURCE_REMOVE_FAILED', `无法移除源文件（${mapFileError(err).code}），已回滚，源文件保持原样`)
        }
      }
      this.db.setItemStatus(record.id, 'needs_recovery')
      this.db.updateOperation(opId, 'needs_recovery', 'ROLLBACK_FAILED', this.now())
      emit('failed', 100)
      return {
        sourcePath,
        ok: false,
        error: fail('NEEDS_RECOVERY', '源文件移除失败且回滚失败，源文件与 Vault 副本均已保留，重启后可恢复')
      }
    }

    // 提交成功
    try {
      this.db.db.transaction(() => {
        this.db.setItemStatus(record.id, 'archived')
        this.db.updateOperation(opId, 'committed', null, this.now())
      })()
    } catch {
      // 源文件已删除、Vault 副本完整；保持 source_removing，启动恢复会自动提交
    }
    const item = this.db.getItem(record.id) ?? undefined
    emit('done', 100)
    this.notifyChanged()
    return { sourcePath, ok: true, item }
  }

  // =====================================================================
  // Restore
  // =====================================================================
  async restore(id: string, mode: RestoreMode, targetDir?: string): Promise<RestoreResult> {
    const item = this.db.getItem(id)
    if (!item) return { status: 'error', error: fail('NOT_FOUND', '找不到该归档文件') }
    if (item.status !== 'archived') {
      return { status: 'error', error: fail('ITEM_NOT_READY', '该文件的事务尚未完成，请重启应用完成恢复后再试') }
    }
    if (!(await pathExists(item.vaultPath))) {
      this.db.setItemStatus(id, 'needs_recovery')
      this.notifyChanged()
      return { status: 'error', error: fail('VAULT_FILE_MISSING', 'Vault 中找不到该文件，已标记为待恢复') }
    }
    const isDir = item.itemType === 'folder'
    let targetPath: string
    if (mode === 'original') {
      targetPath = item.originalPath
    } else if (mode === 'copy') {
      const dir = path.dirname(item.originalPath)
      if (!(await pathExists(dir))) {
        return { status: 'error', error: fail('ORIGINAL_DIR_MISSING', '原位置所在目录已不存在，请选择新位置恢复') }
      }
      const ext = isDir ? '' : path.extname(item.originalName)
      const base = isDir ? item.originalName : item.originalName.slice(0, item.originalName.length - ext.length)
      targetPath = await uniquePath(dir, `${base} (恢复)${ext}`, isDir)
    } else {
      if (!targetDir) return { status: 'error', error: fail('NO_TARGET_DIR', '未选择恢复目标文件夹') }
      const dir = path.resolve(targetDir)
      if (!(await pathExists(dir))) return { status: 'error', error: fail('NO_TARGET_DIR', '目标文件夹不存在') }
      targetPath = path.join(dir, item.originalName)
    }

    if (mode !== 'newLocation') {
      const parent = path.dirname(targetPath)
      if (!(await pathExists(parent))) {
        return { status: 'error', error: fail('ORIGINAL_DIR_MISSING', '原位置所在目录已不存在，请选择新位置恢复') }
      }
    }
    if (await pathExists(targetPath)) {
      return { status: 'conflict', targetPath }
    }

    const opId = newId('op')
    this.active.add(opId)
    const sourcePath = item.vaultPath
    this.db.insertOperation({
      id: opId,
      itemId: id,
      operationType: 'restore',
      sourcePath,
      targetPath,
      state: 'pending',
      errorCode: null,
      createdAt: this.now(),
      updatedAt: this.now()
    })

    try {
      let sameDevice = false
      try {
        sameDevice = await isSameDevice(sourcePath, targetPath)
      } catch {
        sameDevice = false
      }

      const finalizeRestore = (): void => {
        try {
          this.db.db.transaction(() => {
            this.db.deleteItem(id)
            this.db.updateOperation(opId, 'committed', null, this.now())
          })()
        } catch {
          // 即便 DB 失败，文件已回到原位；启动恢复会依据操作记录补齐
        }
        this.notifyChanged()
      }

      let copied = false
      if (sameDevice) {
        try {
          await this.renameFn(sourcePath, targetPath)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'EXDEV') copied = true
          else {
            const mapped = mapFileError(err)
            this.dbFail(opId, mapped.code)
            return { status: 'error', error: mapped }
          }
        }
      } else {
        copied = true
      }

      if (copied) {
        const st = await fsp.lstat(sourcePath)
        const sourceSize = st.isDirectory() ? await computePathSize(sourcePath) : st.size
        const required = sourceSize * 1.05 + 1024 * 1024
        try {
          const free = await this.freeBytesFn(path.dirname(targetPath))
          if (free < required) {
            this.dbFail(opId, 'DISK_FULL')
            return { status: 'error', error: fail('DISK_FULL', '原位置所在磁盘空间不足，无法恢复') }
          }
        } catch {
          // ignore
        }
        const tempPath = `${targetPath}.bhtmp-${opId}`
        this.db.updateOperation(opId, 'copying', null, this.now())
        try {
          if (st.isDirectory()) await this.copyTreeFn(sourcePath, tempPath)
          else await this.copyFileFn(sourcePath, tempPath)
        } catch (err) {
          await removePath(tempPath).catch(() => undefined)
          const mapped = mapFileError(err)
          this.dbFail(opId, mapped.code)
          return { status: 'error', error: mapped }
        }
        this.db.updateOperation(opId, 'verifying', null, this.now())
        let verified: boolean
        if (st.isDirectory()) {
          verified = await verifyTree(sourcePath, tempPath)
        } else {
          const [a, b] = await Promise.all([hashFile(sourcePath), hashFile(tempPath)])
          verified = a.size === b.size && a.hash === b.hash
        }
        if (!verified) {
          await removePath(tempPath).catch(() => undefined)
          this.dbFail(opId, 'VERIFY_FAILED')
          return { status: 'error', error: fail('VERIFY_FAILED', '恢复副本校验失败，Vault 中的文件未受影响') }
        }
        try {
          await this.renameFn(tempPath, targetPath)
        } catch (err) {
          await removePath(tempPath).catch(() => undefined)
          const mapped = mapFileError(err)
          this.dbFail(opId, mapped.code)
          return { status: 'error', error: mapped }
        }
        this.db.updateOperation(opId, 'source_removing', null, this.now())
        try {
          await removePath(sourcePath)
        } catch {
          let rollbackOk = true
          try {
            await removePath(targetPath)
          } catch {
            rollbackOk = false
          }
          if (rollbackOk) {
            this.dbFail(opId, 'SOURCE_REMOVE_FAILED')
            return { status: 'error', error: fail('SOURCE_REMOVE_FAILED', '无法清理 Vault 中的副本，已回滚') }
          }
          this.db.setItemStatus(id, 'needs_recovery')
          this.db.updateOperation(opId, 'needs_recovery', 'ROLLBACK_FAILED', this.now())
          return { status: 'error', error: fail('NEEDS_RECOVERY', '恢复过程回滚失败，已保留原位置与 Vault 两份文件，重启后可恢复') }
        }
      }

      finalizeRestore()
      return { status: 'restored', targetPath }
    } catch (err) {
      const mapped = mapFileError(err)
      this.dbFail(opId, mapped.code)
      return { status: 'error', error: mapped }
    } finally {
      this.active.delete(opId)
    }
  }

  // =====================================================================
  // Reclassify / open / tags / trash
  // =====================================================================
  async changeCategory(id: string, categoryId: CategoryId): Promise<ReclassifyResult> {
    const item = this.db.getItem(id)
    if (!item) return { ok: false, error: fail('NOT_FOUND', '找不到该归档文件') }
    if (!CATEGORY_MAP[categoryId]) return { ok: false, error: fail('INVALID_CATEGORY', '未知分类') }
    if (item.categoryId === categoryId) return { ok: true, item }
    if (item.status !== 'archived') return { ok: false, error: fail('ITEM_NOT_READY', '文件事务尚未完成') }
    const sourcePath = item.vaultPath
    if (!(await pathExists(sourcePath))) {
      this.db.setItemStatus(id, 'needs_recovery')
      this.notifyChanged()
      return { ok: false, error: fail('VAULT_FILE_MISSING', 'Vault 中找不到该文件') }
    }
    const opId = newId('op')
    this.active.add(opId)
    try {
      const destDir = path.join(this.vaultRoot, categoryId)
      await fsp.mkdir(destDir, { recursive: true })
      const targetPath = await uniquePath(destDir, path.basename(sourcePath), item.itemType === 'folder')
      this.db.insertOperation({
        id: opId,
        itemId: id,
        operationType: 'reclassify',
        sourcePath,
        targetPath,
        state: 'pending',
        errorCode: null,
        createdAt: this.now(),
        updatedAt: this.now()
      })
      try {
        await this.renameFn(sourcePath, targetPath)
      } catch (err) {
        const mapped = mapFileError(err)
        this.dbFail(opId, mapped.code)
        return { ok: false, error: mapped }
      }
      try {
        this.db.db.transaction(() => {
          this.db.updateItemCategory(id, categoryId, targetPath)
          this.db.updateOperation(opId, 'committed', null, this.now())
        })()
      } catch (err) {
        // 回滚文件位置
        await this.renameFn(targetPath, sourcePath).catch(() => undefined)
        this.dbFail(opId, 'DB_ERROR')
        return { ok: false, error: fail('DB_ERROR', `更新分类失败：${(err as Error).message}`) }
      }
      this.notifyChanged()
      return { ok: true, item: this.db.getItem(id) ?? undefined }
    } finally {
      this.active.delete(opId)
    }
  }

  updateTags(id: string, tags: string[]): VaultItem | null {
    const cleaned = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).slice(0, 12)
    const item = this.db.updateItemTags(id, cleaned)
    if (item) this.notifyChanged()
    return item
  }

  markOpened(id: string): VaultItem | null {
    this.db.updateItemLastOpened(id, this.now())
    const item = this.db.getItem(id)
    if (item) this.notifyChanged()
    return item
  }

  async trashItem(id: string): Promise<TrashResult> {
    const item = this.db.getItem(id)
    if (!item) return { ok: false, error: fail('NOT_FOUND', '找不到该归档文件') }
    if (!this.trashFn) return { ok: false, error: fail('TRASH_UNAVAILABLE', '系统废纸篓不可用') }
    const opId = newId('op')
    this.active.add(opId)
    try {
      this.db.insertOperation({
        id: opId,
        itemId: id,
        operationType: 'trash',
        sourcePath: item.vaultPath,
        targetPath: '',
        state: 'pending',
        errorCode: null,
        createdAt: this.now(),
        updatedAt: this.now()
      })
      try {
        if (await pathExists(item.vaultPath)) {
          await this.trashFn(item.vaultPath)
        }
      } catch (err) {
        const mapped = mapFileError(err)
        this.dbFail(opId, mapped.code)
        return { ok: false, error: fail(mapped.code, `移入废纸篓失败：${mapped.message}`) }
      }
      try {
        this.db.db.transaction(() => {
          this.db.deleteItem(id)
          this.db.updateOperation(opId, 'committed', null, this.now())
        })()
      } catch {
        // 启动恢复会根据 operation 清理记录
      }
      this.notifyChanged()
      return { ok: true }
    } finally {
      this.active.delete(opId)
    }
  }

  // =====================================================================
  // Vault 迁移
  // =====================================================================
  async migrateVault(newRootRaw: string): Promise<{ ok: boolean; vaultRoot: string; error?: ErrorInfo }> {
    const newRoot = path.resolve(newRootRaw)
    const oldRoot = this.vaultRoot
    if (newRoot === oldRoot) return { ok: true, vaultRoot: oldRoot }
    if (isInside(newRoot, oldRoot) || isInside(oldRoot, newRoot)) {
      return { ok: false, vaultRoot: oldRoot, error: fail('INVALID_VAULT_LOCATION', '新位置不能与当前 Vault 互相包含') }
    }
    if (await pathExists(newRoot)) {
      const entries = (await fsp.readdir(newRoot)).filter((n) => n !== '.DS_Store')
      if (entries.length > 0) {
        return { ok: false, vaultRoot: oldRoot, error: fail('TARGET_NOT_EMPTY', '请选择一个空文件夹作为新的 Vault 位置') }
      }
    }
    const oldExists = await pathExists(oldRoot)
    try {
      if (!oldExists) {
        await fsp.mkdir(newRoot, { recursive: true })
      } else {
        const oldEntries = (await fsp.readdir(oldRoot)).filter((n) => n !== '.DS_Store')
        if (oldEntries.length === 0) {
          if (await pathExists(newRoot)) {
            const remaining = (await fsp.readdir(newRoot)).filter((n) => n !== '.DS_Store')
            if (remaining.length === 0) await fsp.rmdir(newRoot)
          }
          await fsp.mkdir(path.dirname(newRoot), { recursive: true })
          await this.renameFn(oldRoot, newRoot)
        } else {
          // 先复制到新位置并校验，再删除旧目录
          if (await pathExists(newRoot)) {
            const remaining = (await fsp.readdir(newRoot)).filter((n) => n !== '.DS_Store')
            if (remaining.length === 0) await fsp.rmdir(newRoot)
          }
          await fsp.mkdir(path.dirname(newRoot), { recursive: true })
          let sameDevice = false
          try {
            sameDevice = await isSameDevice(oldRoot + path.sep + 'x', newRoot + path.sep + 'x')
          } catch {
            sameDevice = false
          }
          if (sameDevice) {
            await fsp.rename(oldRoot, newRoot)
          } else {
            const free = await this.freeBytesFn(path.dirname(newRoot))
            const size = await computePathSize(oldRoot)
            if (free < size * 1.05 + 1024 * 1024) {
              return { ok: false, vaultRoot: oldRoot, error: fail('DISK_FULL', '新位置磁盘空间不足，无法迁移 Vault') }
            }
            await this.copyTreeFn(oldRoot, newRoot)
            const verified = await verifyTree(oldRoot, newRoot)
            if (!verified) {
              await removePath(newRoot).catch(() => undefined)
              return { ok: false, vaultRoot: oldRoot, error: fail('VERIFY_FAILED', 'Vault 迁移校验失败，原 Vault 未改动') }
            }
            await removePath(oldRoot)
          }
        }
      }
    } catch (err) {
      const mapped = mapFileError(err)
      return { ok: false, vaultRoot: oldRoot, error: fail(mapped.code, `迁移 Vault 失败：${mapped.message}`) }
    }
    this.db.updateAllVaultPaths(oldRoot, newRoot)
    this.vaultRoot = newRoot
    this.notifyChanged()
    return { ok: true, vaultRoot: newRoot }
  }

  // =====================================================================
  // 启动恢复
  // =====================================================================
  async recoverPendingOperations(): Promise<RecoveryReport> {
    const report: RecoveryReport = { recovered: 0, failed: 0, needsReview: [] }
    let incomplete = this.db.listIncompleteOperations()
    for (const op of incomplete) {
      try {
        if (op.operationType === 'ingest') await this.recoverIngestOp(op, report)
        else if (op.operationType === 'restore') await this.recoverRestoreOp(op, report)
        else if (op.operationType === 'reclassify') await this.recoverReclassifyOp(op, report)
        else if (op.operationType === 'trash') await this.recoverTrashOp(op, report)
        else this.markNeedsReview(op, report, '未知操作类型，需人工确认')
      } catch (err) {
        this.markNeedsReview(op, report, `恢复事务时出错：${mapFileError(err).message}`)
      }
    }
    // 处理没有对应未完成操作的 pending_commit 条目
    incomplete = this.db.listIncompleteOperations()
    for (const item of this.db.listItemsByStatus('pending_commit')) {
      if (incomplete.some((op) => op.itemId === item.id)) continue
      const vaultExists = await pathExists(item.vaultPath)
      const sourceExists = await pathExists(item.originalPath)
      if (vaultExists && !sourceExists) {
        this.db.setItemStatus(item.id, 'archived')
        report.recovered++
      } else {
        this.db.setItemStatus(item.id, 'needs_recovery')
        report.needsReview.push({
          opId: '-',
          sourcePath: item.originalPath,
          targetPath: item.vaultPath,
          message: `归档条目 ${item.displayName} 处于未提交状态，请人工确认`
        })
      }
    }
    if (report.recovered || report.failed || report.needsReview.length) this.notifyChanged()
    return report
  }

  private markNeedsReview(
    op: { id: string; itemId: string | null; sourcePath: string; targetPath: string },
    report: RecoveryReport,
    message: string
  ): void {
    try {
      this.db.updateOperation(op.id, 'needs_recovery', 'NEEDS_REVIEW', this.now())
      if (op.itemId && this.db.getItem(op.itemId)) this.db.setItemStatus(op.itemId, 'needs_recovery')
    } catch {
      // ignore
    }
    report.needsReview.push({ opId: op.id, sourcePath: op.sourcePath, targetPath: op.targetPath, message })
  }

  private async buildRecordFromTarget(op: {
    id: string
    itemId: string | null
    sourcePath: string
    targetPath: string
  }, status: 'pending_commit' | 'archived'): Promise<NewItemRecord> {
    const st = await fsp.lstat(op.targetPath)
    const originalName = path.basename(op.sourcePath)
    const inspected = this.deps.platform.inspectPath(op.sourcePath, st)
    const itemType = inspected.itemType
    const extension = itemType === 'folder' ? null : getExtension(originalName)
    const classification = classify({ name: originalName, extension, itemType })
    const sizeBytes = st.isDirectory() ? await computePathSize(op.targetPath) : st.size
    let contentHash: string | null = null
    if (st.isFile() && st.size <= HASH_LIMIT_BYTES) {
      try {
        contentHash = (await hashFile(op.targetPath)).hash
      } catch {
        contentHash = null
      }
    }
    const existing = op.itemId ? this.db.getItem(op.itemId) : null
    return {
      id: existing?.id ?? op.itemId ?? newId('item'),
      originalPath: existing?.originalPath ?? op.sourcePath,
      vaultPath: op.targetPath,
      originalName: existing?.originalName ?? originalName,
      displayName: existing?.displayName ?? originalName,
      extension: existing?.extension ?? extension,
      itemType: existing?.itemType ?? itemType,
      categoryId: existing?.categoryId ?? classification.categoryId,
      sizeBytes: existing?.sizeBytes ?? sizeBytes,
      contentHash: existing?.contentHash ?? contentHash,
      createdAt: existing?.createdAt ?? Math.round(st.birthtimeMs || st.ctimeMs || this.now()),
      archivedAt: existing?.archivedAt ?? this.now(),
      lastOpenedAt: existing?.lastOpenedAt ?? null,
      status,
      classificationBasis: existing?.classificationBasis ?? `${classification.basis}${classification.confident ? '' : '（待确认）'}`,
      shortcutTarget: inspected.shortcutTarget,
      tags: existing ? existing.tags : classification.tags
    }
  }

  private async commitIngestedFromTarget(op: {
    id: string
    itemId: string | null
    sourcePath: string
    targetPath: string
  }): Promise<void> {
    const record = await this.buildRecordFromTarget(op, 'archived')
    const existing = op.itemId ? this.db.getItem(op.itemId) : null
    if (existing) {
      this.db.setItemStatus(existing.id, 'archived')
      this.db.updateItemVaultPath(existing.id, op.targetPath)
      this.db.updateOperation(op.id, 'committed', null, this.now())
    } else {
      this.db.db.transaction(() => {
        this.db.insertItem(record)
        this.db.updateOperation(op.id, 'committed', null, this.now())
      })()
    }
  }

  private async recoverIngestOp(op: IngestOperationLike, report: RecoveryReport): Promise<void> {
    const sourceExists = await pathExists(op.sourcePath)
    const targetExists = await pathExists(op.targetPath)
    const tempPath = `${op.targetPath}.bhtmp-${op.id}`
    const rollbackFailed = (): void => {
      if (op.itemId && this.db.getItem(op.itemId)) this.db.deleteItem(op.itemId)
      this.db.updateOperation(op.id, 'failed', 'RECOVERED_ROLLBACK', this.now())
      report.failed++
    }
    switch (op.state) {
      case 'pending': {
        if (targetExists && !sourceExists) {
          await this.commitIngestedFromTarget(op)
          report.recovered++
          return
        }
        if (sourceExists && !targetExists) {
          await removePath(tempPath).catch(() => undefined)
          rollbackFailed()
          return
        }
        if (!sourceExists && !targetExists) {
          this.markNeedsReview(op, report, '源文件与归档文件均不存在，请人工确认')
          return
        }
        this.markNeedsReview(op, report, '源文件与归档文件同时存在，需人工确认归属')
        return
      }
      case 'copying':
      case 'verifying': {
        if (targetExists && !sourceExists) {
          await removePath(tempPath).catch(() => undefined)
          await this.commitIngestedFromTarget(op)
          report.recovered++
          return
        }
        if (sourceExists && targetExists) {
          const same = await verifyTree(op.sourcePath, op.targetPath)
          if (!same) {
            this.markNeedsReview(op, report, '归档副本校验不一致，为避免数据丢失需人工确认')
            return
          }
          // 复制已完成且校验一致：继续完成“写待提交 → 删源 → 提交”
          const record = await this.buildRecordFromTarget(op, 'pending_commit')
          if (!this.db.getItem(record.id)) this.db.insertItem(record)
          else this.db.updateItemVaultPath(record.id, op.targetPath)
          this.db.updateOperation(op.id, 'source_removing', null, this.now())
          try {
            await removePath(op.sourcePath)
          } catch {
            this.markNeedsReview(op, report, '继续归档时无法删除源文件，已保留两份文件')
            return
          }
          await removePath(tempPath).catch(() => undefined)
          await this.commitIngestedFromTarget(op)
          report.recovered++
          return
        }
        if (sourceExists && !targetExists) {
          await removePath(tempPath).catch(() => undefined)
          rollbackFailed()
          return
        }
        this.markNeedsReview(op, report, '源文件与归档文件均不存在，请人工确认')
        return
      }
      case 'source_removing': {
        if (targetExists && !sourceExists) {
          await this.commitIngestedFromTarget(op)
          report.recovered++
          return
        }
        if (targetExists && sourceExists) {
          const same = await verifyTree(op.sourcePath, op.targetPath)
          if (same) {
            try {
              await removePath(op.sourcePath)
              await this.commitIngestedFromTarget(op)
              report.recovered++
            } catch {
              this.markNeedsReview(op, report, '恢复事务时无法删除源文件，已保留两份文件')
            }
          } else {
            try {
              await removePath(op.targetPath)
              rollbackFailed()
            } catch {
              this.markNeedsReview(op, report, '归档副本校验不一致且回滚失败，需人工确认')
            }
          }
          return
        }
        if (sourceExists && !targetExists) {
          rollbackFailed()
          return
        }
        if (op.itemId && this.db.getItem(op.itemId)) this.db.setItemStatus(op.itemId, 'needs_recovery')
        this.markNeedsReview(op, report, '源文件与归档文件均不存在，请人工确认')
        return
      }
      default:
        if (op.itemId && this.db.getItem(op.itemId)) this.db.setItemStatus(op.itemId, 'needs_recovery')
        this.markNeedsReview(op, report, '归档操作未完成且无法自动恢复')
    }
  }

  private async recoverRestoreOp(op: IngestOperationLike, report: RecoveryReport): Promise<void> {
    const sourceExists = await pathExists(op.sourcePath)
    const targetExists = await pathExists(op.targetPath)
    const tempPath = `${op.targetPath}.bhtmp-${op.id}`
    const finalize = (): void => {
      try {
        this.db.db.transaction(() => {
          if (op.itemId) this.db.deleteItem(op.itemId)
          this.db.updateOperation(op.id, 'committed', null, this.now())
        })()
      } catch {
        // ignore
      }
      report.recovered++
    }
    const failRestore = (): void => {
      this.db.updateOperation(op.id, 'failed', 'RECOVERED_ROLLBACK', this.now())
      report.failed++
    }
    switch (op.state) {
      case 'pending':
      case 'copying':
      case 'verifying': {
        if (targetExists && !sourceExists) {
          await removePath(tempPath).catch(() => undefined)
          finalize()
          return
        }
        if (sourceExists && targetExists) {
          const same = await verifyTree(op.sourcePath, op.targetPath)
          if (same) {
            try {
              await removePath(op.sourcePath)
              await removePath(tempPath).catch(() => undefined)
              finalize()
            } catch {
              this.markNeedsReview(op, report, '恢复事务时无法清理 Vault 副本，需人工确认')
            }
          } else {
            this.markNeedsReview(op, report, '原位置文件与 Vault 文件内容不一致，需人工确认')
          }
          return
        }
        if (sourceExists && !targetExists) {
          await removePath(tempPath).catch(() => undefined)
          failRestore()
          return
        }
        if (op.itemId && this.db.getItem(op.itemId)) this.db.setItemStatus(op.itemId, 'needs_recovery')
        this.markNeedsReview(op, report, 'Vault 文件与原位置文件均不存在，请人工确认')
        return
      }
      case 'source_removing': {
        if (targetExists && !sourceExists) {
          finalize()
          return
        }
        if (targetExists && sourceExists) {
          const same = await verifyTree(op.sourcePath, op.targetPath)
          if (same) {
            try {
              await removePath(op.sourcePath)
              finalize()
            } catch {
              this.markNeedsReview(op, report, '恢复事务时无法清理 Vault 副本，需人工确认')
            }
          } else {
            this.markNeedsReview(op, report, '原位置文件与 Vault 文件内容不一致，需人工确认')
          }
          return
        }
        if (sourceExists && !targetExists) {
          failRestore()
          return
        }
        if (op.itemId && this.db.getItem(op.itemId)) this.db.setItemStatus(op.itemId, 'needs_recovery')
        this.markNeedsReview(op, report, 'Vault 文件与原位置文件均不存在，请人工确认')
        return
      }
      default:
        if (op.itemId && this.db.getItem(op.itemId)) this.db.setItemStatus(op.itemId, 'needs_recovery')
        this.markNeedsReview(op, report, '恢复操作未完成且无法自动恢复')
    }
  }

  private async recoverReclassifyOp(op: IngestOperationLike, report: RecoveryReport): Promise<void> {
    const sourceExists = await pathExists(op.sourcePath)
    const targetExists = await pathExists(op.targetPath)
    if (targetExists && !sourceExists) {
      const rel = path.relative(this.vaultRoot, op.targetPath)
      const categoryId = rel.split(path.sep)[0] as CategoryId
      if (op.itemId && this.db.getItem(op.itemId) && CATEGORY_MAP[categoryId]) {
        this.db.updateItemCategory(op.itemId, categoryId, op.targetPath)
      }
      this.db.updateOperation(op.id, 'committed', null, this.now())
      report.recovered++
      return
    }
    if (sourceExists && !targetExists) {
      this.db.updateOperation(op.id, 'failed', 'RECOVERED_ROLLBACK', this.now())
      report.failed++
      return
    }
    this.markNeedsReview(op, report, '分类移动事务状态不明确，请人工确认')
  }

  private async recoverTrashOp(op: IngestOperationLike, report: RecoveryReport): Promise<void> {
    const sourceExists = await pathExists(op.sourcePath)
    if (sourceExists) {
      this.db.updateOperation(op.id, 'failed', 'RECOVERED_ROLLBACK', this.now())
      report.failed++
      return
    }
    try {
      this.db.db.transaction(() => {
        if (op.itemId) this.db.deleteItem(op.itemId)
        this.db.updateOperation(op.id, 'committed', null, this.now())
      })()
    } catch {
      // ignore
    }
    report.recovered++
  }
}

interface IngestOperationLike {
  id: string
  itemId: string | null
  sourcePath: string
  targetPath: string
  state: string
}
