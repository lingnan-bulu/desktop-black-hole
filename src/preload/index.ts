import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { BlackHoleApi } from '@shared/api'
import { IPC } from '@shared/ipc'
import type { AppSettings, CategoryId, IngestItemResult, IngestProgress, RestoreMode, VaultItem } from '@shared/types'

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: BlackHoleApi = {
  info: () => ipcRenderer.invoke(IPC.appInfo),
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
  openVaultFolder: () => ipcRenderer.invoke(IPC.vaultOpenFolder),
  chooseVaultLocation: () => ipcRenderer.invoke(IPC.vaultChooseLocation),

  getRopeState: () => ipcRenderer.invoke(IPC.ropeState),
  hideRope: () => ipcRenderer.invoke(IPC.ropeHide),
  setRopeMouse: (ignore) => ipcRenderer.invoke(IPC.ropeSetMouse, ignore),
  ropeActivity: () => ipcRenderer.invoke(IPC.ropeActivity),
  triggerSummon: () => ipcRenderer.invoke(IPC.ropeTriggerSummon),

  getOverlayState: () => ipcRenderer.invoke(IPC.overlayState),
  collapseOverlay: () => ipcRenderer.invoke(IPC.overlayCollapse),
  setOverlayCompact: (compact) => ipcRenderer.invoke(IPC.overlaySetCompact, compact),
  pickPaths: () => ipcRenderer.invoke(IPC.itemsPickPaths),
  listItems: () => ipcRenderer.invoke(IPC.itemsList),
  searchItems: (query) => ipcRenderer.invoke(IPC.itemsSearch, query),
  ingestPaths: (paths) => ipcRenderer.invoke(IPC.itemsIngest, paths),
  openItem: (id) => ipcRenderer.invoke(IPC.itemsOpen, id),
  restoreItem: (id: string, mode: RestoreMode, targetDir?: string) =>
    ipcRenderer.invoke(IPC.itemsRestore, { id, mode, targetDir }),
  changeCategory: (id: string, categoryId: CategoryId) =>
    ipcRenderer.invoke(IPC.itemsChangeCategory, { id, categoryId }),
  updateTags: (id, tags) => ipcRenderer.invoke(IPC.itemsUpdateTags, { id, tags }),
  trashItem: (id) => ipcRenderer.invoke(IPC.itemsTrash, { id }),
  revealItem: (id) => ipcRenderer.invoke(IPC.itemsReveal, { id }),
  getRecoveryReport: () => ipcRenderer.invoke(IPC.recoveryGet),
  getItem: (id) => ipcRenderer.invoke(IPC.itemGet, { id }),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },

  onItemsChanged: (cb: (items: VaultItem[]) => void) => on(IPC.evtItemsChanged, cb),
  onIngestProgress: (cb: (p: IngestProgress) => void) => on(IPC.evtIngestProgress, cb),
  onIngestResult: (cb: (r: IngestItemResult) => void) => on(IPC.evtIngestResult, cb),
  onOverlayShown: (cb: () => void) => on(IPC.evtOverlayShown, cb),
  onOverlayHidden: (cb: () => void) => on(IPC.evtOverlayHidden, cb),
  onRopeReset: (cb: () => void) => on(IPC.evtRopeReset, cb),
  onSettingsChanged: (cb: (s: AppSettings) => void) => on(IPC.evtSettingsChanged, cb),
  onToast: (cb: (t: { level: 'info' | 'error' | 'success'; message: string }) => void) => on(IPC.evtToast, cb)
}

contextBridge.exposeInMainWorld('blackHole', api)
