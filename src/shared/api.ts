import type {
  AppInfo,
  AppSettings,
  CategoryId,
  IngestItemResult,
  IngestProgress,
  OverlayState,
  RecoveryReport,
  RestoreMode,
  RestoreResult,
  RopeState,
  SettingsUpdateResult,
  VaultItem
} from './types'

export interface CollapseResult {
  ok: boolean
  busy?: boolean
}

export interface OpenResult {
  ok: boolean
  error?: string
}

export interface TrashConfirmResult {
  ok: boolean
  error?: string
}

export interface ChangeCategoryResult {
  ok: boolean
  item?: VaultItem
  error?: string
}

export interface VaultLocationResult {
  ok: boolean
  cancelled?: boolean
  vaultRoot?: string
  error?: string
}

export interface BlackHoleApi {
  info(): Promise<AppInfo>
  getSettings(): Promise<AppSettings>
  updateSettings(patch: Partial<AppSettings>): Promise<SettingsUpdateResult>
  openVaultFolder(): Promise<void>
  chooseVaultLocation(): Promise<VaultLocationResult>

  // rope view
  getRopeState(): Promise<RopeState>
  hideRope(): Promise<void>
  setRopeMouse(ignore: boolean): Promise<void>
  ropeActivity(): Promise<void>
  triggerSummon(): Promise<void>

  // overlay view
  getOverlayState(): Promise<OverlayState>
  collapseOverlay(): Promise<CollapseResult>
  setOverlayCompact(compact: boolean): Promise<boolean>
  pickPaths(): Promise<string[]>
  listItems(): Promise<VaultItem[]>
  searchItems(query: string): Promise<VaultItem[]>
  ingestPaths(paths: string[]): Promise<IngestItemResult[]>
  openItem(id: string): Promise<OpenResult>
  restoreItem(id: string, mode: RestoreMode, targetDir?: string): Promise<RestoreResult>
  changeCategory(id: string, categoryId: CategoryId): Promise<ChangeCategoryResult>
  updateTags(id: string, tags: string[]): Promise<VaultItem | null>
  trashItem(id: string): Promise<TrashConfirmResult>
  revealItem(id: string): Promise<void>
  getRecoveryReport(): Promise<RecoveryReport | null>
  getItem(id: string): Promise<VaultItem | null>
  getPathForFile(file: File): string

  onItemsChanged(cb: (items: VaultItem[]) => void): () => void
  onIngestProgress(cb: (p: IngestProgress) => void): () => void
  onIngestResult(cb: (r: IngestItemResult) => void): () => void
  onOverlayShown(cb: () => void): () => void
  onOverlayHidden(cb: () => void): () => void
  onRopeReset(cb: () => void): () => void
  onSettingsChanged(cb: (settings: AppSettings) => void): () => void
  onToast(cb: (toast: { level: 'info' | 'error' | 'success'; message: string }) => void): () => void
}
