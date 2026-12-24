import type { PlatformAdapter } from './PlatformAdapter'
import { MacPlatformAdapter } from './macAdapter'
import { WindowsPlatformAdapter } from './winAdapter'

export function createPlatformAdapter(platform: NodeJS.Platform = process.platform): PlatformAdapter {
  if (platform === 'win32') return new WindowsPlatformAdapter()
  return new MacPlatformAdapter()
}

export type { PlatformAdapter, PathInspection } from './PlatformAdapter'
