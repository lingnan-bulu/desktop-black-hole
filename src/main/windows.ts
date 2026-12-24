import { BrowserWindow, screen, type Display } from 'electron'
import * as path from 'node:path'
import { IPC } from '@shared/ipc'
import type { AppSettings } from '@shared/types'

export const ROPE_WIN_WIDTH = 320
export const ROPE_WIN_HEIGHT = 420
export const OVERLAY_WIN_WIDTH = 1120
export const OVERLAY_WIN_HEIGHT = 740
export const OVERLAY_COMPACT_WIDTH = 480
export const OVERLAY_COMPACT_HEIGHT = 76

function compactBoundsFor(display: Display): { x: number; y: number; width: number; height: number } {
  const area = display.workArea && display.workArea.width > 0 ? display.workArea : display.bounds
  const width = Math.min(OVERLAY_COMPACT_WIDTH, Math.max(320, area.width - 24))
  const height = OVERLAY_COMPACT_HEIGHT
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + 12),
    width,
    height
  }
}

function overlayBoundsFor(display: Display): { x: number; y: number; width: number; height: number } {
  const area = display.workArea && display.workArea.width > 0 ? display.workArea : display.bounds
  const width = Math.min(OVERLAY_WIN_WIDTH, Math.max(640, area.width - 48))
  const height = Math.min(OVERLAY_WIN_HEIGHT, Math.max(520, area.height - 48))
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height
  }
}

export interface WindowManagerOptions {
  preloadPath: string
  rendererIndexHtml: string
  rendererDevUrl?: string
  autoHideRopeMs: () => number
  onDisplayUsed: (displayId: string) => void
  onRopeHidden: () => void
}

export class WindowManager {
  private ropeWin: BrowserWindow | null = null
  private overlayWin: BrowserWindow | null = null
  private opts: WindowManagerOptions
  private ropeTimer: NodeJS.Timeout | null = null
  private overlayShowCount = 0
  private overlayVisible = false
  private overlayCompact = false
  private ropeVisible = false
  private cursorIgnore = true

  constructor(opts: WindowManagerOptions) {
    this.opts = opts
  }

  createWindows(): void {
    this.ropeWin = this.createRopeWindow()
    this.overlayWin = this.createOverlayWindow()
  }

  private applyCommonWebPreferences() {
    return {
      preload: this.opts.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  }

  private loadView(win: BrowserWindow, view: 'rope' | 'overlay'): void {
    if (this.opts.rendererDevUrl) {
      const url = new URL(this.opts.rendererDevUrl)
      url.searchParams.set('view', view)
      void win.loadURL(url.toString())
    } else {
      void win.loadFile(this.opts.rendererIndexHtml, { query: { view } })
    }
  }

  private createRopeWindow(): BrowserWindow {
    const win = new BrowserWindow({
      width: ROPE_WIN_WIDTH,
      height: ROPE_WIN_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      acceptFirstMouse: true,
      roundedCorners: false,
      title: 'Desktop Black Hole Rope',
      webPreferences: this.applyCommonWebPreferences()
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.setIgnoreMouseEvents(true, { forward: true })
    this.cursorIgnore = true
    win.on('blur', () => {
      // 不自动隐藏：绳子跟随全局热键/Esc 控制
    })
    win.on('closed', () => {
      this.ropeWin = null
    })
    this.loadView(win, 'rope')
    return win
  }

  private createOverlayWindow(): BrowserWindow {
    const display = screen.getPrimaryDisplay()
    const bounds = overlayBoundsFor(display)
    const win = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      roundedCorners: true,
      title: 'Desktop Black Hole',
      webPreferences: this.applyCommonWebPreferences()
    })
    win.setAlwaysOnTop(true, 'floating')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.on('closed', () => {
      this.overlayWin = null
      this.overlayVisible = false
    })
    this.loadView(win, 'overlay')
    return win
  }

  private chooseDisplay(settings: Pick<AppSettings, 'displayPreference' | 'lastDisplayId'>): Display {
    const all = screen.getAllDisplays()
    if (settings.displayPreference === 'primary') return screen.getPrimaryDisplay()
    if (settings.displayPreference === 'last' && settings.lastDisplayId) {
      const found = all.find((d) => String(d.id) === settings.lastDisplayId)
      if (found) return found
    }
    if (settings.displayPreference === 'cursor') {
      const pt = screen.getCursorScreenPoint()
      return screen.getDisplayNearestPoint(pt)
    }
    return screen.getPrimaryDisplay()
  }

  private updateLastDisplay(display: Display): void {
    try {
      this.opts.onDisplayUsed(String(display.id))
    } catch {
      // ignore
    }
  }

  // ---------------- Rope ----------------
  showRope(settings: Pick<AppSettings, 'displayPreference' | 'lastDisplayId'>): void {
    const win = this.ropeWin
    if (!win) return
    const display = this.chooseDisplay(settings)
    this.updateLastDisplay(display)
    const x = Math.round(display.bounds.x + (display.bounds.width - ROPE_WIN_WIDTH) / 2)
    const y = display.bounds.y
    win.setBounds({ x, y, width: ROPE_WIN_WIDTH, height: ROPE_WIN_HEIGHT })
    win.setIgnoreMouseEvents(true, { forward: true })
    this.cursorIgnore = true
    this.ropeVisible = true
    this.sendToRope(IPC.evtRopeReset)
    win.show()
    win.focus()
    this.resetRopeTimer()
  }

  hideRope(): void {
    if (this.ropeTimer) {
      clearTimeout(this.ropeTimer)
      this.ropeTimer = null
    }
    const wasVisible = this.ropeVisible
    this.ropeVisible = false
    if (this.ropeWin && !this.ropeWin.isDestroyed()) {
      this.ropeWin.setIgnoreMouseEvents(true, { forward: true })
      this.ropeWin.hide()
    }
    if (wasVisible) this.opts.onRopeHidden()
  }

  isRopeVisible(): boolean {
    return this.ropeVisible
  }

  resetRopeTimer(): void {
    if (this.ropeTimer) clearTimeout(this.ropeTimer)
    if (!this.ropeVisible) return
    const ms = Math.max(2000, this.opts.autoHideRopeMs())
    this.ropeTimer = setTimeout(() => {
      if (this.ropeVisible) this.hideRope()
    }, ms)
  }

  setRopeIgnoreMouse(ignore: boolean): void {
    if (!this.ropeWin || this.ropeWin.isDestroyed()) return
    if (this.cursorIgnore === ignore) return
    this.cursorIgnore = ignore
    this.ropeWin.setIgnoreMouseEvents(ignore, { forward: true })
    if (!ignore) this.resetRopeTimer()
  }

  // ---------------- Overlay ----------------
  showOverlay(settings: Pick<AppSettings, 'displayPreference' | 'lastDisplayId'>): void {
    const win = this.overlayWin
    if (!win) return
    const display = this.chooseDisplay(settings)
    this.updateLastDisplay(display)
    this.overlayCompact = false
    win.setBounds(overlayBoundsFor(display))
    this.overlayVisible = true
    this.overlayShowCount++
    win.show()
    win.focus()
    this.sendToOverlay(IPC.evtOverlayShown)
  }

  hideOverlay(): void {
    if (!this.overlayVisible) return
    this.overlayVisible = false
    this.overlayCompact = false
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.sendToOverlay(IPC.evtOverlayHidden)
      this.overlayWin.hide()
    }
  }

  isOverlayVisible(): boolean {
    return this.overlayVisible
  }

  isOverlayCompact(): boolean {
    return this.overlayCompact
  }

  setOverlayCompact(compact: boolean): boolean {
    if (!this.overlayVisible || !this.overlayWin || this.overlayWin.isDestroyed()) {
      this.overlayCompact = false
      return false
    }
    const win = this.overlayWin
    const display = screen.getDisplayMatching(win.getBounds())
    this.overlayCompact = compact
    win.setBounds(compact ? compactBoundsFor(display) : overlayBoundsFor(display))
    if (!compact) {
      win.show()
      win.focus()
    }
    return this.overlayCompact
  }

  refreshOverlayBounds(): void {
    if (!this.overlayVisible || !this.overlayWin || this.overlayWin.isDestroyed()) return
    const display = screen.getDisplayMatching(this.overlayWin.getBounds())
    this.overlayWin.setBounds(this.overlayCompact ? compactBoundsFor(display) : overlayBoundsFor(display))
  }

  getOverlayWindow(): BrowserWindow | null {
    return this.overlayWin
  }

  getRopeWindow(): BrowserWindow | null {
    return this.ropeWin
  }

  getOverlayState(): { visible: boolean; showCount: number } {
    return { visible: this.overlayVisible, showCount: this.overlayShowCount }
  }

  sendToOverlay(channel: string, payload?: unknown): void {
    const win = this.overlayWin
    if (!win || win.isDestroyed()) return
    try {
      win.webContents.send(channel, payload)
    } catch {
      // ignore
    }
  }

  sendToRope(channel: string, payload?: unknown): void {
    const win = this.ropeWin
    if (!win || win.isDestroyed()) return
    try {
      win.webContents.send(channel, payload)
    } catch {
      // ignore
    }
  }

  dispose(): void {
    if (this.ropeTimer) clearTimeout(this.ropeTimer)
    for (const win of [this.ropeWin, this.overlayWin]) {
      if (win && !win.isDestroyed()) win.destroy()
    }
  }
}

export function resolveResourcePath(appPath: string, isPackaged: boolean, resourcesPath: string, relative: string): string {
  if (isPackaged) return path.join(resourcesPath, relative)
  return path.join(appPath, 'build', relative)
}
