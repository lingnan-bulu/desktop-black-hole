import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { BasePlatformAdapter, type PathInspection } from './PlatformAdapter'

const PROTECTED_PREFIXES = [
  '/Applications',
  '/System',
  '/Library',
  '/usr',
  '/bin',
  '/sbin',
  '/private',
  '/dev',
  '/etc',
  '/var',
  '/opt',
  '/cores'
]

export class MacPlatformAdapter extends BasePlatformAdapter {
  readonly platform = 'darwin' as const
  readonly isMac = true
  readonly isWindows = false
  readonly defaultShortcut = 'Control+Alt+Space'
  readonly shortcutSuggestion = '默认 Control+Option+Space，可在设置中修改'
  readonly vaultFolderLabel = '在 Finder 中显示 Vault'

  inspectPath(absPath: string, stat: fs.Stats): PathInspection {
    const lower = absPath.toLowerCase()
    // .app 是应用程序本体：按普通文件类型标记后由 VaultService 拒绝移动
    if (stat.isDirectory() && lower.endsWith('.app')) {
      return { itemType: 'file', shortcutTarget: null }
    }
    if (!stat.isDirectory() && this.isAliasFile(absPath, stat)) {
      return { itemType: 'alias', shortcutTarget: null }
    }
    return super.inspectPath(absPath, stat)
  }

  protected override isAliasFile(absPath: string, stat: fs.Stats): boolean {
    if (!absPath.toLowerCase().endsWith('.alias') && !absPath.toLowerCase().endsWith('.appalias')) {
      // 也识别没有 .alias 扩展名的 Finder 别名（带有 FinderInfo 别名标记）
      if (!stat.isFile()) return false
      try {
        const fd = fs.openSync(absPath, 'r')
        const buf = Buffer.alloc(64)
        const n = fs.readSync(fd, buf, 0, 64, 0)
        fs.closeSync(fd)
        // Finder 别名的魔数 "book"
        return n >= 8 && buf.subarray(0, 4).toString('latin1') === 'book'
      } catch {
        return false
      }
    }
    return true
  }

  isProtectedPath(absPath: string): boolean {
    const resolved = path.resolve(absPath)
    const home = os.homedir()
    if (resolved === '/' || resolved === home) return true
    for (const prefix of PROTECTED_PREFIXES) {
      if (resolved === prefix || resolved.startsWith(prefix + '/')) return true
    }
    // iCloud Drive 同步根目录不做整体收纳
    const icloudRoot = path.join(home, 'Library', 'Mobile Documents')
    if (resolved === icloudRoot) return true
    // 云盘同步根目录（常见第三方）
    for (const name of ['Dropbox', 'Google Drive', 'OneDrive', 'iCloud Drive']) {
      const cloudRoot = path.join(home, name)
      if (resolved === cloudRoot || resolved === path.join(cloudRoot, 'My Drive')) return true
    }
    return false
  }
}
