import type { BlackHoleApi } from '@shared/api'

declare global {
  interface Window {
    blackHole: BlackHoleApi
  }
}

export {}
