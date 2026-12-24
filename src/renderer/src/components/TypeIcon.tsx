import { useId } from 'react'
import type { CategoryId } from '@shared/types'

interface Palette {
  from: string
  to: string
  glow: string
}

const PALETTES: Record<CategoryId, Palette> = {
  documents: { from: '#3b6bff', to: '#67d2ff', glow: 'rgba(80, 150, 255, 0.55)' },
  images: { from: '#7c3aed', to: '#e879f9', glow: 'rgba(190, 100, 255, 0.55)' },
  videos: { from: '#4353ff', to: '#6ee7ff', glow: 'rgba(90, 140, 255, 0.55)' },
  audio: { from: '#6d28d9', to: '#f0abfc', glow: 'rgba(170, 110, 255, 0.55)' },
  archives: { from: '#2563eb', to: '#34d399', glow: 'rgba(50, 170, 210, 0.5)' },
  folders: { from: '#2563eb', to: '#60a5fa', glow: 'rgba(70, 140, 255, 0.5)' },
  apps: { from: '#4f46e5', to: '#a78bfa', glow: 'rgba(130, 110, 255, 0.55)' },
  others: { from: '#475569', to: '#94a3b8', glow: 'rgba(120, 140, 180, 0.45)' }
}

interface Props {
  categoryId: CategoryId
  size?: number
  className?: string
}

export default function TypeIcon({ categoryId, size = 34, className }: Props): JSX.Element {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const palette = PALETTES[categoryId] ?? PALETTES.others
  const gradId = `ti-grad-${uid}`
  const glowId = `ti-glow-${uid}`

  return (
    <svg
      className={`type-icon${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      data-category={categoryId}
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={palette.from} />
          <stop offset="1" stopColor={palette.to} />
        </linearGradient>
        <radialGradient id={glowId} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor={palette.glow} />
          <stop offset="1" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <rect x="4" y="4" width="40" height="40" rx="13" fill={`url(#${gradId})`} />
      <rect x="4" y="4" width="40" height="40" rx="13" fill="none" stroke="rgba(255,255,255,0.22)" />
      <ellipse cx="24" cy="22" rx="18" ry="14" fill={`url(#${glowId})`} opacity="0.55" />
      {categoryId === 'documents' && (
        <g stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 13h9.5L32 18.5V34a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 16 34V14.5A1.5 1.5 0 0 1 17.5 13Z" />
          <path d="M26 13v6h6" />
          <path d="M20.5 25h7M20.5 29.5h5" strokeWidth="2" />
        </g>
      )}
      {categoryId === 'images' && (
        <g>
          <rect x="12.5" y="14" width="23" height="20" rx="3.5" stroke="#ffffff" strokeWidth="2.4" />
          <circle cx="18.5" cy="20" r="2" fill="#ffffff" />
          <path
            d="M14.5 31l6.2-6.4 4.3 4 3.4-3.2 5.1 5.6"
            stroke="#ffffff"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}
      {categoryId === 'videos' && (
        <g>
          <rect x="12" y="15" width="24" height="18" rx="4" stroke="#ffffff" strokeWidth="2.4" />
          <path d="M21.5 19.8v8.4l7-4.2-7-4.2Z" fill="#ffffff" />
          <path d="M16.5 11.5v3.5M31.5 11.5v3.5" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity="0.75" />
        </g>
      )}
      {categoryId === 'audio' && (
        <g>
          <path
            d="M21 31.5V16.5l11-2.5v13.5"
            stroke="#ffffff"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <ellipse cx="17.5" cy="31.5" rx="3.8" ry="2.8" fill="#ffffff" />
          <ellipse cx="28.5" cy="27.5" rx="3.8" ry="2.8" fill="#ffffff" />
          <path d="M21 21l11-2.5" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}
      {categoryId === 'archives' && (
        <g stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 16.5l11-4.5 11 4.5v14l-11 5-11-5v-14Z" />
          <path d="M13 16.5l11 4.8 11-4.8M24 21.3v14" />
          <path d="M24 11v5" strokeWidth="2" />
        </g>
      )}
      {categoryId === 'folders' && (
        <g stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11.5 17.5a3 3 0 0 1 3-3h5.2l2.6 3h11.2a3 3 0 0 1 3 3V31a3 3 0 0 1-3 3h-19a3 3 0 0 1-3-3V17.5Z" />
          <path d="M12 22h24" strokeWidth="2" opacity="0.65" />
        </g>
      )}
      {categoryId === 'apps' && (
        <g stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M27.5 14.5l6 6-11.2 11.2-7.3 1.3 1.3-7.3L27.5 14.5Z" />
          <path d="M25 17l6 6" />
          <circle cx="30.5" cy="17.5" r="5" opacity="0.5" />
        </g>
      )}
      {categoryId === 'others' && (
        <g fill="#ffffff">
          <path d="M24 12l2.6 7.4L34 22l-7.4 2.6L24 32l-2.6-7.4L14 22l7.4-2.6L24 12Z" />
          <circle cx="33" cy="15" r="1.8" opacity="0.85" />
          <circle cx="15.5" cy="31" r="1.5" opacity="0.7" />
        </g>
      )}
    </svg>
  )
}
