import { dialog, ipcMain, shell } from 'electron'
import * as fsp from 'node:fs/promises'
import { IPC } from '@shared/ipc'
import { searchItems } from '@shared/search'
import type { CategoryId, RestoreMode, VaultItem } from '@shared/types'
import type { AppDatabase } from './services/db'
import type { VaultService } from './services/vaultService'
import type { Logger } from './logger'
import type { WindowManager } from './windows'
import type {
  AppInfo,
  AppSettings,
  RecoveryReport,
  SettingsUpdateResult
} from '@shared/types'
import type { CollapseResult, OpenResult, VaultLocationResult } from '@shared/api'

export interface IpcRuntime {
  db: AppDatabase
  vaultService: VaultService
  windows: WindowManager
  logger: Logger
  getSettings(): AppSettings
  getInfo(): AppInfo
  applySettings(patch: Partial<AppSettings>): Promise<SettingsUpdateResult>
  migrateVault(newRoot: string): Promise<{ ok: boolean; vaultRoot: string; error?: string }>
  enqueue<T>(task: () => Promise<T>): Promise<T>
  isBusy(): boolean
  getRecoveryReport(): RecoveryReport | null
}

export function registerIpc(runtime: IpcRuntime): void {
  const { db, vaultService, windows, logger } = runtime

  const handle = (channel: string, fn: (...args: never[]) => unknown): void => {
    ipcMain.handle(channel, async (_event, ...args) => {
      try {
        return await (fn as (...a: unknown[]) => unknown)(...args)
      } catch (err) {
        logger.error(`IPC ${channel} failed`, (err as Error)?.stack ?? String(err))
        throw err
      }
    })
  }

  handle(IPC.appInfo, () => runtime.getInfo())
  handle(IPC.settingsGet, () => runtime.getSettings())
  handle(IPC.settingsUpdate, (patch: Partial<AppSettings>) => runtime.applySettings(patch ?? {}))

  handle(IPC.vaultOpenFolder, async () => {
    const root = vaultService.getVaultRoot()
    await fsp.mkdir(root, { recursive: true }).catch(() => undefined)
    await shell.openPath(root)
  })

  handle(IPC.vaultChooseLocation, async (): Promise<VaultLocationResult> => {
    if (runtime.isBusy()) return { ok: false, error: '文件事务进行中，请稍后再更改 Vault 位置' }
    const parent = windows.getOverlayWindow() ?? undefined
    const result = parent
      ? await dialog.showOpenDialog(parent, {
          title: '选择新的 Vault 文件夹（需为空文件夹）',
          properties: ['openDirectory', 'createDirectory'],
          buttonLabel: '选为 Vault 位置'
        })
      : await dialog.showOpenDialog({
          title: '选择新的 Vault 文件夹（需为空文件夹）',
          properties: ['openDirectory', 'createDirectory'],
          buttonLabel: '选为 Vault 位置'
        })
    if (result.canceled || result.filePaths.length === 0) return { ok: false, cancelled: true }
    const res = await runtime.migrateVault(result.filePaths[0])
    if (!res.ok) return { ok: false, error: res.error }
    return { ok: true, vaultRoot: res.vaultRoot }
  })

  // rope
  handle(IPC.ropeState, () => ({ visible: windows.isRopeVisible() }))
  handle(IPC.ropeHide, () => {
    windows.hideRope()
  })
  handle(IPC.ropeSetMouse, (ignore: boolean) => {
    windows.setRopeIgnoreMouse(Boolean(ignore))
  })
  handle(IPC.ropeActivity, () => {
    windows.resetRopeTimer()
  })
  handle(IPC.ropeTriggerSummon, () => {
    windows.hideRope()
    windows.showOverlay(runtime.getSettings())
  })

  // overlay
  handle(IPC.overlayState, () => windows.getOverlayState())
  handle(IPC.overlayCollapse, (): CollapseResult => {
    if (runtime.isBusy()) return { ok: false, busy: true }
    windows.hideOverlay()
    return { ok: true }
  })
  handle(IPC.overlaySetCompact, (compact?: unknown) => windows.setOverlayCompact(Boolean(compact)))

  handle(IPC.itemsPickPaths, async (): Promise<string[]> => {
    const parent = windows.getOverlayWindow() ?? undefined
    const options = {
      title: '选择要收进黑洞的文件或文件夹',
      properties: ['openFile', 'openDirectory', 'multiSelections'] as Array<
        'openFile' | 'openDirectory' | 'multiSelections'
      >,
      buttonLabel: '收进黑洞'
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  })

  handle(IPC.itemsList, (): VaultItem[] => db.listArchivedItems())
  handle(IPC.itemGet, (payload?: { id?: string }) => (payload?.id ? db.getItem(payload.id) : null))
  handle(IPC.itemsSearch, (query?: string) => searchItems(db.listArchivedItems(), String(query ?? '')))

  handle(IPC.itemsIngest, (paths?: unknown) => {
    const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string' && p.length > 0) : []
    return runtime.enqueue(async () => {
      const results = []
      for (const sourcePath of list) {
        const res = await vaultService.ingest(sourcePath)
        if (res.ok) logger.info('ingest ok', { sourcePath, itemId: res.item?.id, vaultPath: res.item?.vaultPath })
        else logger.warn('ingest failed', { sourcePath, error: res.error })
        windows.sendToOverlay(IPC.evtIngestResult, res)
        results.push(res)
      }
      return results
    })
  })

  handle(IPC.itemsOpen, async (payload?: { id?: string }): Promise<OpenResult> => {
    const id = payload?.id
    if (!id) return { ok: false, error: '缺少文件 ID' }
    const item = db.getItem(id)
    if (!item) return { ok: false, error: '找不到该归档文件' }
    const errMsg = await shell.openPath(item.vaultPath)
    if (errMsg) return { ok: false, error: `无法打开文件：${errMsg}` }
    vaultService.markOpened(id)
    return { ok: true }
  })

  handle(
    IPC.itemsRestore,
    (payload?: { id?: string; mode?: RestoreMode; targetDir?: string }) => {
      const { id, mode = 'original', targetDir } = payload ?? {}
      if (!id) return { status: 'error', error: { code: 'BAD_REQUEST', message: '缺少文件 ID' } }
      return runtime.enqueue(async () => {
        let dir = targetDir
        if (mode === 'newLocation' && !dir) {
          const parent = windows.getOverlayWindow() ?? undefined
          const options = {
            title: '选择恢复到哪个文件夹',
            properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
            buttonLabel: '恢复到此处'
          }
          const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
          if (result.canceled || result.filePaths.length === 0) return { status: 'cancelled' as const }
          dir = result.filePaths[0]
        }
        const res = await vaultService.restore(id, mode, dir)
        logger.info('restore', { id, mode, status: res.status, target: 'targetPath' in res ? res.targetPath : undefined })
        return res
      })
    }
  )

  handle(IPC.itemsChangeCategory, (payload?: { id?: string; categoryId?: CategoryId }) => {
    const { id, categoryId } = payload ?? {}
    if (!id || !categoryId) return { ok: false, error: '参数不完整' }
    return runtime.enqueue(async () => {
      const res = await vaultService.changeCategory(id, categoryId)
      return { ok: res.ok, item: res.item, error: res.error?.message }
    })
  })

  handle(IPC.itemsUpdateTags, (payload?: { id?: string; tags?: string[] }) => {
    const { id, tags } = payload ?? {}
    if (!id || !Array.isArray(tags)) return null
    return vaultService.updateTags(id, tags)
  })

  handle(IPC.itemsTrash, (payload?: { id?: string }) => {
    const id = payload?.id
    if (!id) return { ok: false, error: '缺少文件 ID' }
    return runtime.enqueue(async () => {
      const res = await vaultService.trashItem(id)
      logger.info('trash', { id, ok: res.ok, error: res.error })
      return { ok: res.ok, error: res.error?.message }
    })
  })

  handle(IPC.itemsReveal, (payload?: { id?: string }) => {
    const id = payload?.id
    if (!id) return
    const item = db.getItem(id)
    if (item) shell.showItemInFolder(item.vaultPath)
  })

  handle(IPC.recoveryGet, () => runtime.getRecoveryReport())
}
