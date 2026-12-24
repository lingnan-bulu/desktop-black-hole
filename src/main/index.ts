import { app, dialog, globalShortcut, Menu, nativeImage, shell, Tray } from 'electron'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { IPC } from '@shared/ipc'
import type {
  AppInfo,
  AppSettings,
  RecoveryReport,
  SettingsUpdateResult
} from '@shared/types'
import { Logger } from './logger'
import { WindowManager } from './windows'
import { AppDatabase } from './services/db'
import { VaultService } from './services/vaultService'
import { createPlatformAdapter, type PlatformAdapter } from './platform'
import { registerIpc, type IpcRuntime } from './ipc'

app.setName('DesktopBlackHole')
if (process.env.BLACKHOLE_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.BLACKHOLE_USER_DATA))
}

let windows: WindowManager | null = null
let settings: AppSettings
let db: AppDatabase
let vaultService: VaultService
let platform: PlatformAdapter
let logger: Logger
let tray: Tray | null = null
let recoveryReport: RecoveryReport | null = null
let shortcutRegistered = false
let shortcutError: string | undefined
let quitting = false
let quitWaitTimer: NodeJS.Timeout | null = null
let mutationChain: Promise<unknown> = Promise.resolve()
let pendingTasks = 0

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!windows) return
    if (windows.isOverlayVisible()) windows.getOverlayWindow()?.focus()
    else windows.showRope(settings)
  })
  main().catch((err) => {
    console.error('Fatal startup error', err)
    dialog.showErrorBox('桌面黑洞启动失败', String((err as Error)?.stack ?? err))
    app.quit()
  })
}


function isBusy(): boolean {
  return (vaultService?.isBusy() ?? false) || pendingTasks > 0
}

async function main(): Promise<void> {
  await app.whenReady()

  const userDataDir = app.getPath('userData')
  logger = new Logger(path.join(userDataDir, 'logs', 'main.log'))
  logger.info('启动桌面黑洞', { version: app.getVersion(), platform: process.platform, userDataDir })

  process.on('uncaughtException', (err) => {
    logger.error('uncaughtException', err.stack ?? String(err))
  })
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandledRejection', reason instanceof Error ? reason.stack : String(reason))
  })

  platform = createPlatformAdapter()
  db = new AppDatabase(path.join(userDataDir, 'blackhole.db'))

  const defaults: AppSettings = {
    shortcut: platform.defaultShortcut,
    vaultRoot: platform.defaultVaultRoot(userDataDir),
    displayPreference: 'cursor',
    lastDisplayId: null,
    autoHideRopeMs: 15000
  }
  settings = db.getSettings(defaults)
  if (!settings.vaultRoot) settings.vaultRoot = defaults.vaultRoot
  try {
    await fsp.mkdir(settings.vaultRoot, { recursive: true })
    await fsp.access(settings.vaultRoot)
  } catch (err) {
    logger.warn('Vault 目录不可用，回退到默认位置', { from: settings.vaultRoot, error: String(err) })
    settings.vaultRoot = defaults.vaultRoot
    await fsp.mkdir(settings.vaultRoot, { recursive: true }).catch(() => undefined)
  }
  db.saveSettings(settings)

  vaultService = new VaultService({
    vaultRoot: settings.vaultRoot,
    db,
    platform,
    onProgress: (p) => windows?.sendToOverlay(IPC.evtIngestProgress, p),
    onChanged: () => broadcastItems()
  })
  vaultService.setTrashFn(async (p) => {
    await shell.trashItem(p)
  })

  windows = new WindowManager({
    preloadPath: path.join(__dirname, '../preload/index.js'),
    rendererIndexHtml: path.join(__dirname, '../renderer/index.html'),
    rendererDevUrl: process.env['ELECTRON_RENDERER_URL'],
    autoHideRopeMs: () => settings.autoHideRopeMs,
    onDisplayUsed: (displayId) => {
      if (settings.lastDisplayId !== displayId) {
        settings = { ...settings, lastDisplayId: displayId }
        try {
          db.saveSettings(settings)
        } catch {
          // ignore
        }
      }
    },
    onRopeHidden: () => undefined
  })

  const runtime: IpcRuntime = {
    db,
    vaultService,
    windows,
    logger,
    getSettings: () => settings,
    getInfo,
    applySettings,
    migrateVault: async (newRoot: string) => {
      if (isBusy()) return { ok: false, vaultRoot: vaultService.getVaultRoot(), error: '文件事务进行中，请稍后再更改 Vault 位置' }
      return enqueue(async () => {
        const res = await vaultService.migrateVault(newRoot)
        if (res.ok) {
          settings = { ...settings, vaultRoot: res.vaultRoot }
          db.saveSettings(settings)
          windows?.sendToOverlay(IPC.evtSettingsChanged, settings)
          broadcastItems()
        }
        return { ok: res.ok, vaultRoot: res.vaultRoot, error: res.error?.message }
      })
    },
    enqueue,
    isBusy,
    getRecoveryReport: () => recoveryReport
  }

  registerIpc(runtime)
  windows.createWindows()

  // 启动恢复未完成事务
  try {
    recoveryReport = await vaultService.recoverPendingOperations()
    logger.info('事务恢复完成', recoveryReport)
    if (recoveryReport.needsReview.length > 0) {
      const detail = recoveryReport.needsReview
        .map((r) => `• ${r.message}\n  源：${r.sourcePath}\n  目标：${r.targetPath}`)
        .join('\n\n')
      void dialog.showMessageBox({
        type: 'warning',
        title: '桌面黑洞 · 需要人工确认',
        message: `有 ${recoveryReport.needsReview.length} 个文件事务无法自动恢复`,
        detail,
        buttons: ['知道了']
      })
    }
  } catch (err) {
    logger.error('恢复事务失败', (err as Error)?.stack ?? String(err))
  }

  registerInitialShortcut()
  createTray()

  app.on('activate', () => {
    if (windows && !windows.isOverlayVisible() && !windows.isRopeVisible()) windows.showRope(settings)
  })
  app.on('window-all-closed', () => {
    // 应用常驻后台：不退出
  })
  app.on('before-quit', (event) => {
    if (!quitting && isBusy()) {
      event.preventDefault()
      logger.info('文件事务进行中，延迟退出')
      if (windows) {
        windows.sendToOverlay(IPC.evtToast, { level: 'info', message: '正在等待文件事务安全完成，完成后将自动退出…' })
      }
      if (!quitWaitTimer) {
        quitWaitTimer = setInterval(() => {
          if (!isBusy()) {
            if (quitWaitTimer) clearInterval(quitWaitTimer)
            quitWaitTimer = null
            quitting = true
            app.quit()
          }
        }, 200)
      }
      return
    }
    quitting = true
  })
  app.on('will-quit', () => {
    if (quitWaitTimer) clearInterval(quitWaitTimer)
    globalShortcut.unregisterAll()
    try {
      windows?.dispose()
    } catch {
      // ignore
    }
    try {
      db?.close()
    } catch {
      // ignore
    }
  })
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  pendingTasks++
  const run = mutationChain.then(task, task)
  mutationChain = run.then(
    () => undefined,
    () => undefined
  )
  return run.finally(() => {
    pendingTasks = Math.max(0, pendingTasks - 1)
    if (quitting && !isBusy()) app.quit()
  })
}

function broadcastItems(): void {
  try {
    windows?.sendToOverlay(IPC.evtItemsChanged, db.listArchivedItems())
  } catch {
    // ignore
  }
}

function getInfo(): AppInfo {
  return {
    platform: process.platform,
    isMac: platform.isMac,
    isWindows: platform.isWindows,
    version: app.getVersion(),
    vaultRoot: vaultService.getVaultRoot(),
    shortcutSuggestion: platform.shortcutSuggestion,
    shortcutRegistered,
    shortcutError
  }
}

function onShortcutPressed(): void {
  if (!windows) return
  if (windows.isOverlayVisible()) {
    windows.getOverlayWindow()?.focus()
  } else if (windows.isRopeVisible()) {
    windows.hideRope()
  } else {
    windows.showRope(settings)
  }
}

function tryRegisterShortcut(accelerator: string): boolean {
  if (!accelerator) return false
  try {
    return globalShortcut.register(accelerator, onShortcutPressed)
  } catch {
    return false
  }
}

function registerInitialShortcut(): void {
  globalShortcut.unregisterAll()
  shortcutRegistered = tryRegisterShortcut(settings.shortcut)
  if (!shortcutRegistered) {
    shortcutError = `全局快捷键 ${settings.shortcut} 注册失败（可能被其他应用占用）`
    logger.warn(shortcutError)
    void dialog.showMessageBox({
      type: 'warning',
      title: '桌面黑洞 · 快捷键冲突',
      message: '全局快捷键注册失败',
      detail: `${settings.shortcut} 可能已被其他应用占用。\n可以点击菜单栏/托盘图标召唤，或打开黑洞后在「设置」里更换快捷键。`,
      buttons: ['知道了']
    })
  } else {
    shortcutError = undefined
    logger.info('全局快捷键已注册', { shortcut: settings.shortcut })
  }
}

async function applySettings(patch: Partial<AppSettings>): Promise<SettingsUpdateResult> {
  if (!patch) return { ok: true, settings }
  let next: AppSettings = { ...settings }

  if (patch.shortcut !== undefined && patch.shortcut !== settings.shortcut) {
    const acc = String(patch.shortcut).trim()
    if (!acc) return { ok: false, error: '快捷键不能为空', settings }
    globalShortcut.unregister(settings.shortcut)
    const ok = tryRegisterShortcut(acc)
    if (!ok) {
      const restored = tryRegisterShortcut(settings.shortcut)
      shortcutRegistered = restored
      shortcutError = restored ? undefined : `原快捷键 ${settings.shortcut} 恢复失败`
      return { ok: false, error: '该快捷键无效或已被其他应用占用，已保留原快捷键', settings }
    }
    next.shortcut = acc
    shortcutRegistered = true
    shortcutError = undefined
    settings = next
    db.saveSettings(settings)
  }

  if (patch.vaultRoot !== undefined && patch.vaultRoot !== settings.vaultRoot) {
    if (isBusy()) return { ok: false, error: '文件事务进行中，请稍后再更改 Vault 位置', settings }
    const res = await vaultService.migrateVault(String(patch.vaultRoot))
    if (!res.ok) return { ok: false, error: res.error?.message ?? '迁移 Vault 失败', settings }
    next = { ...settings, vaultRoot: res.vaultRoot }
    settings = next
    db.saveSettings(settings)
  }

  if (patch.displayPreference && ['cursor', 'primary', 'last'].includes(patch.displayPreference)) {
    next = { ...next, displayPreference: patch.displayPreference }
  }
  if (patch.lastDisplayId !== undefined) {
    next = { ...next, lastDisplayId: patch.lastDisplayId }
  }
  if (typeof patch.autoHideRopeMs === 'number' && Number.isFinite(patch.autoHideRopeMs)) {
    next = { ...next, autoHideRopeMs: Math.min(120000, Math.max(3000, Math.round(patch.autoHideRopeMs))) }
  }
  settings = next
  db.saveSettings(settings)
  windows?.sendToOverlay(IPC.evtSettingsChanged, settings)
  return { ok: true, settings }
}

function createTray(): void {
  try {
    const iconPath = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(app.getAppPath(), 'build', 'icon.png')
    let icon = nativeImage.createFromPath(iconPath)
    if (!icon.isEmpty()) {
      icon = icon.resize({ width: 18, height: 18 })
    }
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
    tray.setToolTip('桌面黑洞 · 点击召唤')
    const menu = Menu.buildFromTemplate([
      {
        label: '召唤黑洞',
        click: () => {
          if (!windows) return
          if (windows.isOverlayVisible()) windows.getOverlayWindow()?.focus()
          else windows.showRope(settings)
        }
      },
      {
        label: '打开 Vault 文件夹',
        click: () => {
          const root = vaultService.getVaultRoot()
          void fsp.mkdir(root, { recursive: true }).then(() => shell.openPath(root))
        }
      },
      { type: 'separator' },
      {
        label: '退出桌面黑洞',
        click: () => app.quit()
      }
    ])
    tray.setContextMenu(menu)
    tray.on('double-click', () => {
      if (!windows) return
      if (windows.isOverlayVisible()) windows.getOverlayWindow()?.focus()
      else windows.showRope(settings)
    })
  } catch (err) {
    logger.warn('创建托盘图标失败', String(err))
  }
}
