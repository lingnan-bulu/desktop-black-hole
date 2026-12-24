import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { CATEGORIES } from '@shared/categories'
import type {
  AppSettings,
  CategoryId,
  ItemStatus,
  ItemType,
  OperationRecord,
  OperationState,
  OperationType,
  VaultItem
} from '@shared/types'

interface ItemRow {
  id: string
  original_path: string
  vault_path: string
  original_name: string
  display_name: string
  extension: string | null
  item_type: string
  category_id: string | null
  size_bytes: number | null
  content_hash: string | null
  created_at: number | null
  archived_at: number
  last_opened_at: number | null
  status: string
  classification_basis: string | null
  shortcut_target: string | null
}

interface OperationRow {
  id: string
  item_id: string | null
  operation_type: string
  source_path: string
  target_path: string
  state: string
  error_code: string | null
  created_at: number
  updated_at: number
}

export interface NewItemRecord {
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
  lastOpenedAt?: number | null
  status: ItemStatus
  classificationBasis: string | null
  shortcutTarget?: string | null
  tags?: string[]
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  original_path TEXT NOT NULL,
  vault_path TEXT NOT NULL,
  original_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  extension TEXT,
  item_type TEXT NOT NULL,
  category_id TEXT,
  size_bytes INTEGER,
  content_hash TEXT,
  created_at INTEGER,
  archived_at INTEGER,
  last_opened_at INTEGER,
  status TEXT NOT NULL,
  classification_basis TEXT,
  shortcut_target TEXT
);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT,
  sort_order INTEGER
);
CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS item_tags (
  item_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (item_id, tag_id)
);
CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  item_id TEXT,
  operation_type TEXT NOT NULL,
  source_path TEXT NOT NULL,
  target_path TEXT NOT NULL,
  state TEXT NOT NULL,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_items_archived ON items(archived_at);
CREATE INDEX IF NOT EXISTS idx_item_tags_item ON item_tags(item_id);
CREATE INDEX IF NOT EXISTS idx_operations_state ON operations(state);
`

export class AppDatabase {
  readonly db: Database.Database

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    }
    this.db = new Database(dbPath)
    if (dbPath !== ':memory:') this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.db.exec(SCHEMA)
    this.seedCategories()
  }

  close(): void {
    this.db.close()
  }

  private seedCategories(): void {
    const stmt = this.db.prepare(
      `INSERT INTO categories (id, name, icon, color, sort_order) VALUES (@id, @name, @icon, @color, @sortOrder)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color, sort_order = excluded.sort_order`
    )
    const tx = this.db.transaction(() => {
      for (const c of CATEGORIES) stmt.run(c)
    })
    tx()
  }

  // ---------- settings ----------
  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    if (!row) return fallback
    try {
      return JSON.parse(row.value) as T
    } catch {
      return fallback
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }

  getSettings(defaults: AppSettings): AppSettings {
    const stored = this.getSetting<Partial<AppSettings>>('app', {})
    return { ...defaults, ...stored }
  }

  saveSettings(settings: AppSettings): void {
    this.setSetting('app', settings)
  }

  // ---------- tags ----------
  private ensureTagIds(names: string[]): string[] {
    const ids: string[] = []
    const selectStmt = this.db.prepare('SELECT id FROM tags WHERE name = ?')
    const insertStmt = this.db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)')
    for (const raw of names) {
      const name = raw.trim()
      if (!name) continue
      const existing = selectStmt.get(name) as { id: string } | undefined
      if (existing) {
        ids.push(existing.id)
      } else {
        const id = `tag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        insertStmt.run(id, name)
        ids.push(id)
      }
    }
    return ids
  }

  private setItemTags(itemId: string, names: string[]): void {
    this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(itemId)
    const ids = this.ensureTagIds(names)
    const insert = this.db.prepare('INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)')
    for (const tagId of ids) insert.run(itemId, tagId)
  }

  getTagsForItem(itemId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT t.name AS name FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = ? ORDER BY t.name`
      )
      .all(itemId) as Array<{ name: string }>
    return rows.map((r) => r.name)
  }

  updateItemTags(itemId: string, tags: string[]): VaultItem | null {
    const tx = this.db.transaction(() => {
      this.setItemTags(itemId, tags)
    })
    tx()
    return this.getItem(itemId)
  }

  // ---------- items ----------
  private toVaultItem(row: ItemRow): VaultItem {
    return {
      id: row.id,
      originalPath: row.original_path,
      vaultPath: row.vault_path,
      originalName: row.original_name,
      displayName: row.display_name,
      extension: row.extension,
      itemType: row.item_type as ItemType,
      categoryId: (row.category_id ?? 'others') as CategoryId,
      sizeBytes: row.size_bytes ?? 0,
      contentHash: row.content_hash,
      createdAt: row.created_at ?? row.archived_at,
      archivedAt: row.archived_at,
      lastOpenedAt: row.last_opened_at,
      status: row.status as ItemStatus,
      tags: this.getTagsForItem(row.id),
      classificationBasis: row.classification_basis
    }
  }

  insertItem(rec: NewItemRecord): VaultItem {
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO items (
            id, original_path, vault_path, original_name, display_name, extension, item_type, category_id,
            size_bytes, content_hash, created_at, archived_at, last_opened_at, status, classification_basis, shortcut_target
          ) VALUES (
            @id, @originalPath, @vaultPath, @originalName, @displayName, @extension, @itemType, @categoryId,
            @sizeBytes, @contentHash, @createdAt, @archivedAt, @lastOpenedAt, @status, @classificationBasis, @shortcutTarget
          )`
        )
        .run({
          id: rec.id,
          originalPath: rec.originalPath,
          vaultPath: rec.vaultPath,
          originalName: rec.originalName,
          displayName: rec.displayName,
          extension: rec.extension,
          itemType: rec.itemType,
          categoryId: rec.categoryId,
          sizeBytes: rec.sizeBytes,
          contentHash: rec.contentHash,
          createdAt: rec.createdAt,
          archivedAt: rec.archivedAt,
          lastOpenedAt: rec.lastOpenedAt ?? null,
          status: rec.status,
          classificationBasis: rec.classificationBasis,
          shortcutTarget: rec.shortcutTarget ?? null
        })
      if (rec.tags?.length) this.setItemTags(rec.id, rec.tags)
    })
    tx()
    return this.getItem(rec.id) as VaultItem
  }

  getItem(id: string): VaultItem | null {
    const row = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as ItemRow | undefined
    return row ? this.toVaultItem(row) : null
  }

  getItemByVaultPath(vaultPath: string): VaultItem | null {
    const row = this.db.prepare('SELECT * FROM items WHERE vault_path = ?').get(vaultPath) as ItemRow | undefined
    return row ? this.toVaultItem(row) : null
  }

  listItems(): VaultItem[] {
    const rows = this.db.prepare('SELECT * FROM items ORDER BY archived_at DESC').all() as ItemRow[]
    return rows.map((r) => this.toVaultItem(r))
  }

  listArchivedItems(): VaultItem[] {
    const rows = this.db
      .prepare("SELECT * FROM items WHERE status = 'archived' ORDER BY archived_at DESC")
      .all() as ItemRow[]
    return rows.map((r) => this.toVaultItem(r))
  }

  listItemsByStatus(status: ItemStatus): VaultItem[] {
    const rows = this.db.prepare('SELECT * FROM items WHERE status = ? ORDER BY archived_at DESC').all(status) as ItemRow[]
    return rows.map((r) => this.toVaultItem(r))
  }

  setItemStatus(id: string, status: ItemStatus): void {
    this.db.prepare('UPDATE items SET status = ? WHERE id = ?').run(status, id)
  }

  updateItemVaultPath(id: string, vaultPath: string): void {
    this.db.prepare('UPDATE items SET vault_path = ? WHERE id = ?').run(vaultPath, id)
  }

  updateItemCategory(id: string, categoryId: CategoryId, vaultPath?: string): void {
    if (vaultPath) {
      this.db.prepare('UPDATE items SET category_id = ?, vault_path = ? WHERE id = ?').run(categoryId, vaultPath, id)
    } else {
      this.db.prepare('UPDATE items SET category_id = ? WHERE id = ?').run(categoryId, id)
    }
  }

  updateItemLastOpened(id: string, ts: number): void {
    this.db.prepare('UPDATE items SET last_opened_at = ? WHERE id = ?').run(ts, id)
  }

  deleteItem(id: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(id)
      this.db.prepare('DELETE FROM items WHERE id = ?').run(id)
    })
    tx()
  }

  updateAllVaultPaths(oldRoot: string, newRoot: string): void {
    const rows = this.db.prepare('SELECT id, vault_path FROM items').all() as Array<{ id: string; vault_path: string }>
    const stmt = this.db.prepare('UPDATE items SET vault_path = ? WHERE id = ?')
    const tx = this.db.transaction(() => {
      for (const r of rows) {
        if (r.vault_path === oldRoot || r.vault_path.startsWith(oldRoot + path.sep)) {
          stmt.run(newRoot + r.vault_path.slice(oldRoot.length), r.id)
        }
      }
    })
    tx()
  }

  // ---------- operations ----------
  insertOperation(op: OperationRecord): void {
    this.db
      .prepare(
        `INSERT INTO operations (id, item_id, operation_type, source_path, target_path, state, error_code, created_at, updated_at)
         VALUES (@id, @itemId, @operationType, @sourcePath, @targetPath, @state, @errorCode, @createdAt, @updatedAt)`
      )
      .run({ ...op, errorCode: op.errorCode ?? null })
  }

  updateOperation(id: string, state: OperationState, errorCode: string | null = null, updatedAt = Date.now()): void {
    this.db.prepare('UPDATE operations SET state = ?, error_code = ?, updated_at = ? WHERE id = ?').run(state, errorCode, updatedAt, id)
  }

  getOperation(id: string): OperationRecord | null {
    const row = this.db.prepare('SELECT * FROM operations WHERE id = ?').get(id) as OperationRow | undefined
    return row ? this.toOperation(row) : null
  }

  private toOperation(row: OperationRow): OperationRecord {
    return {
      id: row.id,
      itemId: row.item_id,
      operationType: row.operation_type as OperationType,
      sourcePath: row.source_path,
      targetPath: row.target_path,
      state: row.state as OperationState,
      errorCode: row.error_code,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  listIncompleteOperations(): OperationRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM operations WHERE state IN ('pending', 'copying', 'verifying', 'source_removing', 'needs_recovery') ORDER BY created_at ASC"
      )
      .all() as OperationRow[]
    return rows.map((r) => this.toOperation(r))
  }

  listOperations(limit = 100): OperationRecord[] {
    const rows = this.db.prepare('SELECT * FROM operations ORDER BY created_at DESC LIMIT ?').all(limit) as OperationRow[]
    return rows.map((r) => this.toOperation(r))
  }
}
