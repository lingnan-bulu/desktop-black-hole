import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { BasePlatformAdapter, type PathInspection } from './PlatformAdapter'

export class WindowsPlatformAdapter extends BasePlatformAdapter {
  readonly platform = 'win32' as const
  readonly isMac = false
  readonly isWindows = true
  readonly defaultShortcut = 'Control+Shift+Space'
  readonly shortcutSuggestion = '默认 Ctrl+Shift+Space，可在设置中修改'
  readonly vaultFolderLabel = '在资源管理器中打开 Vault'

  override defaultVaultRoot(userDataDir: string): string {
    const localAppData = process.env.LOCALAPPDATA
    if (localAppData) return path.join(localAppData, 'DesktopBlackHole', 'Vault')
    return path.join(userDataDir, 'Vault')
  }

  inspectPath(absPath: string, stat: fs.Stats): PathInspection {
    if (!stat.isDirectory() && absPath.toLowerCase().endsWith('.lnk')) {
      return { itemType: 'shortcut', shortcutTarget: null }
    }
    return super.inspectPath(absPath, stat)
  }

  isProtectedPath(absPath: string): boolean {
    const resolved = path.resolve(absPath)
    const driveRoot = path.parse(resolved).root
    if (resolved === driveRoot) return true
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const protectedPrefixes = [
      systemRoot,
      process.env.ProgramFiles || 'C:\\Program Files',
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      process.env.ProgramData || 'C:\\ProgramData',
      path.dirname(process.execPath)
    ].map((p) => path.resolve(p).toLowerCase())
    const lower = resolved.toLowerCase()
    return protectedPrefixes.some((p) => lower === p || lower.startsWith(p + path.sep))
  }

  override async resolveShortcutTarget(absPath: string): Promise<string | null> {
    if (!absPath.toLowerCase().endsWith('.lnk')) return null
    const escaped = absPath.replace(/'/g, "''")
    const script = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${escaped}'); if ($s.TargetPath) { Write-Output $s.TargetPath }`
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 4000, windowsHide: true },
        (err, stdout) => {
          if (err) return resolve(null)
          const out = String(stdout).trim()
          resolve(out ? out : null)
        }
      )
    })
  }
}
