import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import './styles/rope.css'

type Mode = 'idle' | 'hover' | 'drag' | 'releasing' | 'summoned'

const ANCHOR = { x: 160, y: 0 }
const IDLE_LEN = 104
const THRESHOLD = 110
const MAX_EXTRA = 300
const HIT_RADIUS = 46
const ROPE_HIT_HALF = 20
const RING_RADIUS = 34
const RING_CIRCUM = 2 * Math.PI * RING_RADIUS

interface Phys {
  mode: Mode
  x: number
  y: number
  vx: number
  vy: number
  pointerX: number
  pointerY: number
  offsetX: number
  offsetY: number
  pointerId: number
  triggered: boolean
  hideCalled: boolean
  interactive: boolean
  releaseAt: number
  lastActivity: number
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export default function RopeApp(): JSX.Element {
  const [mode, setMode] = useState<Mode>('idle')
  const modeRef = useRef<Mode>('idle')
  const rootRef = useRef<HTMLDivElement>(null)
  const downRef = useRef<(e: ReactPointerEvent<HTMLDivElement>) => void>(() => undefined)
  const pendantRef = useRef<HTMLDivElement>(null)
  const ropeRef = useRef<SVGPathElement>(null)
  const glowRef = useRef<SVGPathElement>(null)
  const ringRef = useRef<SVGCircleElement>(null)
  const hintRef = useRef<HTMLDivElement>(null)
  const physRef = useRef<Phys>({
    mode: 'idle',
    x: ANCHOR.x,
    y: IDLE_LEN,
    vx: 0,
    vy: 0,
    pointerX: -999,
    pointerY: -999,
    offsetX: 0,
    offsetY: 0,
    pointerId: -1,
    triggered: false,
    hideCalled: false,
    interactive: false,
    releaseAt: 0,
    lastActivity: 0
  })

  const applyMode = (m: Mode): void => {
    physRef.current.mode = m
    modeRef.current = m
    setMode(m)
  }

  useEffect(() => {
    const api = window.blackHole
    const p = physRef.current
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const isHit = (px: number, py: number): boolean => {
      const dx = px - p.x
      const dy = py - p.y
      if (Math.hypot(dx, dy) <= HIT_RADIUS) return true
      const ax = ANCHOR.x
      const ay = ANCHOR.y
      const bx = p.x
      const by = p.y
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1
      const t = clamp(((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2, 0, 1)
      const cx = ax + (bx - ax) * t
      const cy = ay + (by - ay) * t
      return Math.hypot(px - cx, py - cy) <= ROPE_HIT_HALF
    }

    const resetRope = (): void => {
      p.mode = 'idle'
      modeRef.current = 'idle'
      setMode('idle')
      p.x = ANCHOR.x
      p.y = IDLE_LEN
      p.vx = 0
      p.vy = 0
      p.triggered = false
      p.hideCalled = false
      p.interactive = false
      p.releaseAt = 0
      void api.setRopeMouse(true)
      void api.ropeActivity()
    }

    const markActivity = (force = false): void => {
      const now = performance.now()
      if (force || now - p.lastActivity > 700) {
        p.lastActivity = now
        void api.ropeActivity()
      }
    }

    const onMouseMove = (e: MouseEvent): void => {
      p.pointerX = e.clientX
      p.pointerY = e.clientY
      if (p.mode === 'drag' || p.mode === 'releasing' || p.mode === 'summoned') return
      const hit = isHit(e.clientX, e.clientY)
      if (hit !== p.interactive) {
        p.interactive = hit
        void api.setRopeMouse(!hit)
        if (hit) {
          applyMode('hover')
          markActivity(true)
        } else if (p.mode === 'hover') {
          applyMode('idle')
        }
      } else if (hit) {
        markActivity()
      }
    }

    const onPointerMove = (e: PointerEvent): void => {
      p.pointerX = e.clientX
      p.pointerY = e.clientY
      if (p.mode === 'drag') markActivity()
    }

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
      if (p.mode === 'summoned' || p.mode === 'releasing') return
      if (e.button !== 0) return
      if (!isHit(e.clientX, e.clientY)) return
      p.pointerX = e.clientX
      p.pointerY = e.clientY
      p.offsetX = e.clientX - p.x
      p.offsetY = e.clientY - p.y
      p.pointerId = e.pointerId
      p.triggered = false
      p.hideCalled = false
      applyMode('drag')
      try {
        rootRef.current?.setPointerCapture(e.pointerId)
      } catch {
        // ignore
      }
      void api.setRopeMouse(false)
      markActivity(true)
      e.preventDefault()
    }
    downRef.current = onPointerDown

    const endDrag = (e: PointerEvent): void => {
      if (p.mode !== 'drag') return
      try {
        rootRef.current?.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
      p.pointerId = -1
      if (p.triggered) return
      p.releaseAt = performance.now()
      applyMode('releasing')
      markActivity(true)
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        void api.hideRope()
      }
    }

    const onVisibility = (): void => {
      if (!document.hidden) {
        p.lastActivity = 0
      }
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', endDrag)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibility)
    const offReset = api.onRopeReset(resetRope)
    void api.getRopeState().then((s) => {
      if (s.visible) resetRope()
    })

    let raf = 0
    let last = performance.now()

    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) {
        last = now
        return
      }
      const step = clamp((now - last) / 16.6667, 0.2, 2.5)
      last = now

      let tx = ANCHOR.x
      let ty = IDLE_LEN
      if (p.mode === 'drag') {
        const rawX = p.pointerX - p.offsetX
        const rawY = p.pointerY - p.offsetY
        tx = clamp(rawX, ANCHOR.x - 115, ANCHOR.x + 115)
        ty = clamp(rawY, ANCHOR.y + 44, IDLE_LEN + MAX_EXTRA)
      } else if (p.mode === 'idle' || p.mode === 'hover') {
        const amp = reduced ? 0 : p.mode === 'hover' ? 4.2 : 2.6
        const period = p.mode === 'hover' ? 2900 : 4200
        tx = ANCHOR.x + amp * Math.sin((now / period) * Math.PI * 2)
        ty = IDLE_LEN + amp * 0.22 * Math.cos((now / period) * Math.PI * 2)
      } else if (p.mode === 'releasing') {
        tx = ANCHOR.x
        ty = IDLE_LEN
      } else if (p.mode === 'summoned') {
        tx = p.x
        ty = p.y
      }

      const k = p.mode === 'drag' ? 0.38 : p.mode === 'releasing' ? 0.22 : 0.16
      const damp = p.mode === 'drag' ? 0.62 : p.mode === 'releasing' ? 0.74 : 0.82
      p.vx = (p.vx + (tx - p.x) * k * step) * Math.pow(damp, step)
      p.vy = (p.vy + (ty - p.y) * k * step) * Math.pow(damp, step)
      p.x += p.vx * step
      p.y += p.vy * step

      const extra = p.y - IDLE_LEN
      if (p.mode === 'drag' && !p.triggered && extra >= THRESHOLD) {
        p.triggered = true
        applyMode('summoned')
        try {
          if (p.pointerId >= 0) rootRef.current?.releasePointerCapture(p.pointerId)
        } catch {
          // ignore
        }
        p.pointerId = -1
        void api.triggerSummon()
      }

      if (p.mode === 'releasing' && !p.hideCalled) {
        const settled =
          now - p.releaseAt > 200 &&
          Math.abs(p.x - ANCHOR.x) < 0.8 &&
          Math.abs(p.y - IDLE_LEN) < 0.8 &&
          Math.hypot(p.vx, p.vy) < 0.25
        const timeout = now - p.releaseAt > 900
        if (settled || timeout) {
          p.hideCalled = true
          void api.hideRope()
        }
      }

      // ---- DOM 更新（不触发 React 重渲染）----
      const pendant = pendantRef.current
      if (pendant) {
        pendant.style.transform = `translate3d(${(p.x - 40).toFixed(2)}px, ${(p.y - 40).toFixed(2)}px, 0)`
      }
      const lagX = (tx - p.x) * 0.9
      const lagY = (ty - p.y) * 0.9
      const c1x = ANCHOR.x
      const c1y = ANCHOR.y + (p.y - ANCHOR.y) * 0.38
      const c2x = p.x - lagX * 0.7 + (p.x - ANCHOR.x) * 0.1
      const c2y = p.y - (p.y - ANCHOR.y) * 0.3 + lagY * 0.5
      const d = `M ${ANCHOR.x} ${ANCHOR.y} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p.x.toFixed(2)} ${p.y.toFixed(2)}`
      ropeRef.current?.setAttribute('d', d)
      glowRef.current?.setAttribute('d', d)

      const ring = ringRef.current
      if (ring) {
        const progress = clamp(extra / THRESHOLD, 0, 1)
        ring.style.strokeDashoffset = `${RING_CIRCUM * (1 - progress)}`
        ring.style.opacity = p.mode === 'drag' ? '1' : '0'
      }
      const hint = hintRef.current
      if (hint) {
        hint.style.transform = `translate3d(${ANCHOR.x}px, ${(p.y + 58).toFixed(2)}px, 0)`
      }
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', endDrag)
      window.removeEventListener('pointercancel', endDrag)
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibility)
      offReset()
    }
  }, [])

  return (
    <div
      ref={rootRef}
      className={`rope-root mode-${mode}`}
      onPointerDown={(e) => downRef.current(e)}
      data-testid="rope-root"
    >
      <svg className="rope-svg" viewBox="0 0 320 420" width="320" height="420" aria-hidden="true">
        <defs>
          <linearGradient id="ropeGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(196,181,253,0.12)" />
            <stop offset="35%" stopColor="rgba(196,181,253,0.55)" />
            <stop offset="100%" stopColor="#e9d5ff" />
          </linearGradient>
          <linearGradient id="ropeGlowGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(139,92,246,0)" />
            <stop offset="60%" stopColor="rgba(139,92,246,0.5)" />
            <stop offset="100%" stopColor="rgba(103,232,249,0.6)" />
          </linearGradient>
          <filter id="ropeBlur" x="-60%" y="-20%" width="220%" height="140%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
          <radialGradient id="anchorGlow" cx="50%" cy="0%" r="100%">
            <stop offset="0%" stopColor="rgba(196,181,253,0.55)" />
            <stop offset="100%" stopColor="rgba(196,181,253,0)" />
          </radialGradient>
        </defs>
        <ellipse cx={ANCHOR.x} cy={0} rx={26} ry={10} fill="url(#anchorGlow)" />
        <path ref={glowRef} className="rope-glow" stroke="url(#ropeGlowGradient)" filter="url(#ropeBlur)" />
        <path ref={ropeRef} className="rope-line" stroke="url(#ropeGradient)" />
        <circle cx={ANCHOR.x} cy={1.5} r={3.2} className="rope-anchor-dot" />
      </svg>

      <div ref={pendantRef} className="rope-pendant" data-testid="rope-pendant">
        <div className="pendant-halo" />
        <div className="pendant-orb">
          <span className="orb-inner" />
          <span className="orb-spark" />
        </div>
        <svg className="pendant-ring" viewBox="0 0 80 80" width="80" height="80" aria-hidden="true">
          <circle className="pendant-ring-track" cx="40" cy="40" r={RING_RADIUS} />
          <circle
            ref={ringRef}
            className="pendant-ring-progress"
            cx="40"
            cy="40"
            r={RING_RADIUS}
            style={{ strokeDasharray: RING_CIRCUM, strokeDashoffset: RING_CIRCUM, opacity: 0 }}
            transform="rotate(-90 40 40)"
          />
        </svg>
      </div>

      <div ref={hintRef} className="rope-hint" aria-hidden="true">
        <span className="hint-hover">按住并向下拉</span>
        <span className="hint-drag">继续向下拉，召唤黑洞</span>
      </div>
    </div>
  )
}
