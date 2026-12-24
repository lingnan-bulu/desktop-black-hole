import * as fs from 'node:fs'
import * as path from 'node:path'
import type { ItemType } from '@shared/types'

export interface PathInspection {
  itemType: ItemType
  shortcutTarget: string | null
}

export interface PlatformAdapter {
  readonly platform: NodeJS.Platform
  readonly isMac: boolean
  readonly isWindows: boolean
  readonly defaultShortcut: string
  readonly shortcutSuggestion: string
  readonly vaultFolderLabel: string
  defaultVaultRoot(userDataDir: string): string
  inspectPath(absPath: string, stat: fs.Stats): PathInspection
  isProtectedPath(absPath: string): boolean
  isCloudPlaceholder(absPath: string): boolean
  resolveShortcutTarget(absPath: string): Promise<string | null>
  displayKey(displayId: number): string
}

export abstract class BasePlatformAdapter implements PlatformAdapter {
  abstract readonly platform: NodeJS.Platform
  abstract readonly isMac: boolean
  abstract readonly isWindows: boolean
  abstract readonly defaultShortcut: string
  abstract readonly shortcutSuggestion: string
  abstract readonly vaultFolderLabel: string

  defaultVaultRoot(userDataDir: string): string {
    return path.join(userDataDir, 'Vault')
  }

  inspectPath(absPath: string, stat: fs.Stats): PathInspection {
    const base = path.basename(absPath)
    const lower = base.toLowerCase()
    if (stat.isDirectory()) {
      if (this.isMac && lower.endsWith('.app')) {
        return { itemType: 'file', shortcutTarget: null }
      }
      return { itemType: 'folder', shortcutTarget: null }
    }
    if (this.isWindows && lower.endsWith('.lnk')) {
      return { itemType: 'shortcut', shortcutTarget: null }
    }
    if (this.isMac && this.isAliasFile(absPath, stat)) {
      return { itemType: 'alias', shortcutTarget: null }
    }
    return { itemType: 'file', shortcutTarget: null }
  }

  protected isAliasFile(_absPath: string, _stat: fs.Stats): boolean {
    return false
  }

  abstract isProtectedPath(absPath: string): boolean

  isCloudPlaceholder(absPath: string): boolean {
    try {
      if (absPath.toLowerCase().endsWith('.icloud')) return true
      const dir = path.dirname(absPath)
      const sibling = path.join(dir, `.${path.basename(absPath)}.icloud`)
      return fs.existsSync(sibling)
    } catch {
      return false
    }
  }

  async resolveShortcutTarget(_absPath: string): Promise<string | null> {
    return null
  }

  displayKey(displayId: number): string {
    return String(displayId)
  }
}
