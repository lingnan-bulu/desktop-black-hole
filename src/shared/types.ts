export type CategoryId =
  | 'documents'
  | 'images'
  | 'videos'
  | 'audio'
  | 'archives'
  | 'folders'
  | 'apps'
  | 'others'

export interface Category {
  id: CategoryId
  name: string
  icon: string
  color: string
  sortOrder: number
}

export type ItemType = 'file' | 'folder' | 'shortcut' | 'alias'

export type ItemStatus = 'pending_commit' | 'archived' | 'needs_recovery'

export interface VaultItem {
  id: string
  originalPath: string
  vaultPath: string
  originalName: string
  displayName: string
  extension: string | null
  itemType: ItemType
  categoryId: CategoryId
  sizeBytes: number
  contentHash: string | null
  createdAt: number
  archivedAt: number
  lastOpenedAt: number | null
  status: ItemStatus
  tags: string[]
  classificationBasis: string | null
}

export type OperationState =
  | 'pending'
  | 'copying'
  | 'verifying'
  | 'source_removing'
  | 'committed'
  | 'failed'
  | 'needs_recovery'

export type OperationType = 'ingest' | 'restore' | 'reclassify' | 'trash' | 'recover'

export interface OperationRecord {
  id: string
  itemId: string | null
  operationType: OperationType
  sourcePath: string
  targetPath: string
  state: OperationState
  errorCode: string | null
  createdAt: number
  updatedAt: number
}

export interface ErrorInfo {
  code: string
  message: string
}

export type IngestPhase = 'preparing' | 'copying' | 'verifying' | 'committing' | 'done' | 'failed'

export interface IngestProgress {
  opId: string
  sourcePath: string
  targetPath?: string
  phase: IngestPhase
  percent: number
}

export interface IngestItemResult {
  sourcePath: string
  ok: boolean
  item?: VaultItem
  error?: ErrorInfo
}

export type RestoreMode = 'original' | 'copy' | 'newLocation'

export type RestoreResult =
  | { status: 'restored'; targetPath: string }
  | { status: 'conflict'; targetPath: string }
  | { status: 'cancelled' }
  | { status: 'busy' }
  | { status: 'error'; error: ErrorInfo }

export type DisplayPreference = 'cursor' | 'primary' | 'last'

export interface AppSettings {
  shortcut: string
  vaultRoot: string
  displayPreference: DisplayPreference
  lastDisplayId: string | null
  autoHideRopeMs: number
}

export interface SettingsUpdateResult {
  ok: boolean
  error?: string
  settings?: AppSettings
}

export interface RecoveryReport {
  recovered: number
  failed: number
  needsReview: Array<{ opId: string; sourcePath: string; targetPath: string; message: string }>
}

export interface ShortcutStatus {
  registered: boolean
  accelerator: string
  error?: string
}

export interface AppInfo {
  platform: NodeJS.Platform
  isMac: boolean
  isWindows: boolean
  version: string
  vaultRoot: string
  shortcutSuggestion: string
  shortcutRegistered: boolean
  shortcutError?: string
}

export interface RopeState {
  visible: boolean
}

export interface OverlayState {
  visible: boolean
  showCount: number
}
