import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent } from 'react'
import { CATEGORIES, CATEGORY_MAP, categoryName } from '@shared/categories'
import { countByCategory, layoutOrbit, recentItems } from '@shared/orbitLayout'
import type { LayoutMode } from '@shared/orbitLayout'
import { searchItems } from '@shared/search'
import type {
  AppInfo,
  AppSettings,
  CategoryId,
  IngestItemResult,
  IngestProgress,
  RecoveryReport,
  RestoreMode,
  VaultItem
} from '@shared/types'
import BlackHoleCanvas from './components/BlackHoleCanvas'
import type { BlackHoleEffect } from './components/BlackHoleCanvas'
import ContextMenu from './components/ContextMenu'
import type { CardAction } from './components/ContextMenu'
import DetailPanel from './components/DetailPanel'
import FileCard from './components/FileCard'
import IngestLayer from './components/IngestLayer'
import type { Ghost } from './components/IngestLayer'
import SettingsPanel from './components/SettingsPanel'
import Toasts from './components/Toasts'
import type { ToastItem } from './components/Toasts'
import TypeIcon from './components/TypeIcon'
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion'
import { basename } from './lib/format'
import './styles/overlay.css'

interface GhostInternal extends Ghost {
  sourcePath: string
  flightDone: boolean
  finalizing: boolean
  batchId: string
  batchSize: number
  result?: IngestItemResult
}

interface PanZoom {
  x: number
  y: number
  zoom: number
}

interface PanDrag {
  pointerId: number
  startX: number
  startY: number
  panX: number
  panY: number
  moved: boolean
}

const DEFAULT_VIEW: PanZoom = { x: 0, y: 0, zoom: 1 }

const DOCK_CATEGORY_IDS: CategoryId[] = ['documents', 'images', 'videos', 'apps']
const DOCK_LABELS: Partial<Record<CategoryId, string>> = { apps: '应用' }

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function progressLabelFor(p: IngestProgress): { label: string; percent: number | null } {
  switch (p.phase) {
    case 'preparing':
      return { label: '准备归档…', percent: null }
    case 'copying':
      return { label: `复制中 ${Math.round(p.percent)}%`, percent: p.percent }
    case 'verifying':
      return { label: '校验文件…', percent: 100 }
    case 'committing':
      return { label: '安全提交…', percent: 100 }
    case 'done':
      return { label: '完成', percent: 100 }
    case 'failed':
      return { label: '失败', percent: null }
    default:
      return { label: `处理中…`, percent: null }
  }
}

export default function OverlayApp(): JSX.Element {
  const reducedMotion = usePrefersReducedMotion()
  const reducedMotionRef = useRef(reducedMotion)
  useEffect(() => {
    reducedMotionRef.current = reducedMotion
  }, [reducedMotion])

  const [items, setItems] = useState<VaultItem[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [visible, setVisible] = useState(false)
  const [compact, setCompact] = useState(false)
  const [showNonce, setShowNonce] = useState(0)
  const [summoning, setSummoning] = useState(false)
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight })
  const [query, setQuery] = useState('')
  const [viewMode, setViewMode] = useState<'overview' | 'category'>('overview')
  const [activeCategory, setActiveCategory] = useState<CategoryId | null>(null)
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; itemId: string } | null>(null)
  const [confirmTrash, setConfirmTrash] = useState<VaultItem | null>(null)
  const [restoreConflict, setRestoreConflict] = useState<{ item: VaultItem; targetPath: string } | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [ghosts, setGhosts] = useState<GhostInternal[]>([])
  const ghostsRef = useRef<GhostInternal[]>([])
  const ghostByPathRef = useRef<Map<string, string>>(new Map())
  const [dragState, setDragState] = useState({ active: false, hot: false })
  const dragDepthRef = useRef(0)
  const [nearHole, setNearHole] = useState(false)
  const nearHoleRef = useRef(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [effect, setEffect] = useState<BlackHoleEffect>({ type: 'none', key: 0 })
  const [flash, setFlash] = useState<{ key: number; type: 'success' | 'failure' } | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [panZoom, setPanZoom] = useState<PanZoom>(DEFAULT_VIEW)
  const [panning, setPanning] = useState(false)
  const panDragRef = useRef<PanDrag | null>(null)
  const [recovery, setRecovery] = useState<RecoveryReport | null>(null)
  const [recoveryDismissed, setRecoveryDismissed] = useState(false)

  const timersRef = useRef<Set<number>>(new Set())
  const toastSeqRef = useRef(0)

  const later = useCallback((fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id)
      fn()
    }, ms)
    timersRef.current.add(id)
    return id
  }, [])

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
      timers.clear()
    }
  }, [])

  const toast = useCallback(
    (level: ToastItem['level'], message: string): void => {
      const id = ++toastSeqRef.current
      setToasts((prev) => [...prev.slice(-3), { id, level, message }])
      later(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, level === 'error' ? 5200 : 3200)
    },
    [later]
  )

  const setGhostsSafe = useCallback((updater: (prev: GhostInternal[]) => GhostInternal[]): void => {
    const next = updater(ghostsRef.current)
    ghostsRef.current = next
    setGhosts(next)
  }, [])

  const triggerEffect = useCallback(
    (type: 'success' | 'failure'): void => {
      const key = Date.now() + Math.random()
      setEffect({ type, key })
      setFlash({ key, type })
      later(() => {
        setFlash((f) => (f && f.key === key ? null : f))
      }, 680)
    },
    [later]
  )

  const removeGhost = useCallback(
    (id: string): void => {
      const g = ghostsRef.current.find((x) => x.id === id)
      setGhostsSafe((prev) => prev.filter((x) => x.id !== id))
      if (g && ghostByPathRef.current.get(g.sourcePath) === id) ghostByPathRef.current.delete(g.sourcePath)
    },
    [setGhostsSafe]
  )

  const finalizeGhost = useCallback(
    (id: string): void => {
      const g = ghostsRef.current.find((x) => x.id === id)
      if (!g || !g.flightDone || !g.result || g.finalizing) return
      const res = g.result
      if (res.ok) {
        setGhostsSafe((prev) =>
          prev.map((x) =>
            x.id === id ? { ...x, finalizing: true, phase: 'swallowed', progressLabel: '已收入黑洞', percent: 100 } : x
          )
        )
        triggerEffect('success')
        if (g.batchSize === 1 && res.item) toast('success', `已收入黑洞：${res.item.displayName}`)
        later(() => removeGhost(id), 440)
      } else {
        const msg = res.error?.message ?? '归档失败'
        setGhostsSafe((prev) =>
          prev.map((x) =>
            x.id === id ? { ...x, finalizing: true, phase: 'rejected', progressLabel: msg, percent: null } : x
          )
        )
        triggerEffect('failure')
        toast('error', `「${g.name}」归档失败：${msg}`)
        later(() => removeGhost(id), 2200)
      }
    },
    [later, removeGhost, setGhostsSafe, toast, triggerEffect]
  )

  const handleProgress = useCallback(
    (p: IngestProgress): void => {
      const gid = ghostByPathRef.current.get(p.sourcePath)
      if (!gid) return
      const { label, percent } = progressLabelFor(p)
      setGhostsSafe((prev) =>
        prev.map((x) => (x.id === gid && !x.finalizing ? { ...x, progressLabel: label, percent } : x))
      )
    },
    [setGhostsSafe]
  )

  const handleResult = useCallback(
    (r: IngestItemResult): void => {
      const gid = ghostByPathRef.current.get(r.sourcePath)
      if (!gid) {
        if (r.ok && r.item) toast('success', `已收入黑洞：${r.item.displayName}`)
        else if (!r.ok) toast('error', `归档失败：${r.error?.message ?? basename(r.sourcePath)}`)
        return
      }
      const g = ghostsRef.current.find((x) => x.id === gid)
      if (!g || g.result || g.finalizing) return
      setGhostsSafe((prev) => prev.map((x) => (x.id === gid ? { ...x, result: r } : x)))
      finalizeGhost(gid)
    },
    [finalizeGhost, setGhostsSafe, toast]
  )

  const startGhosts = useCallback(
    (paths: string[], dropX: number, dropY: number): void => {
      const batchId = `b${Date.now()}`
      const batchSize = paths.length
      const created: GhostInternal[] = paths.map((sourcePath, i) => ({
        id: `${batchId}-${i}`,
        sourcePath,
        batchId,
        batchSize,
        name: basename(sourcePath) || sourcePath,
        startX: dropX + ((i % 5) - 2) * 26,
        startY: dropY + ((i % 3) - 1) * 20,
        phase: 'flying',
        progressLabel: '准备归档…',
        percent: null,
        flightDone: false,
        finalizing: false
      }))
      setGhostsSafe((prev) => [...prev, ...created])

      created.forEach((g, i) => {
        ghostByPathRef.current.set(g.sourcePath, g.id)
        const delay = reducedMotionRef.current ? 110 + i * 20 : 500 + i * 90
        later(() => {
          setGhostsSafe((prev) =>
            prev.map((x) =>
              x.id === g.id && x.phase === 'flying'
                ? { ...x, flightDone: true, phase: 'holding', progressLabel: '正在吸入事件视界…' }
                : { ...x, flightDone: x.id === g.id ? true : x.flightDone }
            )
          )
          finalizeGhost(g.id)
        }, delay)
      })

      window.blackHole
        .ingestPaths(paths)
        .then((results) => {
          results.forEach((res, i) => {
            const g = created[i]
            if (!g) return
            const current = ghostsRef.current.find((x) => x.id === g.id)
            if (current && !current.result && !current.finalizing) {
              setGhostsSafe((prev) => prev.map((x) => (x.id === g.id ? { ...x, result: res } : x)))
              finalizeGhost(g.id)
            }
          })
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err)
          for (const g of created) {
            const current = ghostsRef.current.find((x) => x.id === g.id)
            if (current && !current.result && !current.finalizing) {
              setGhostsSafe((prev) =>
                prev.map((x) =>
                  x.id === g.id
                    ? {
                        ...x,
                        result: {
                          sourcePath: g.sourcePath,
                          ok: false,
                          error: { code: 'IPC_FAILED', message: msg }
                        }
                      }
                    : x
                )
              )
              finalizeGhost(g.id)
            }
          }
        })
    },
    [finalizeGhost, later, setGhostsSafe]
  )

  const waitForExpanded = useCallback(
    (): Promise<void> =>
      new Promise((resolve) => {
        const deadline = Date.now() + 800
        const check = (): void => {
          if (window.innerWidth > 600 || Date.now() > deadline) {
            setViewport({ width: window.innerWidth, height: window.innerHeight })
            requestAnimationFrame(() => resolve())
            return
          }
          window.setTimeout(check, 16)
        }
        check()
      }),
    []
  )

  const requestCompact = useCallback(
    async (next: boolean): Promise<void> => {
      try {
        const actual = await window.blackHole.setOverlayCompact(next)
        if (actual) {
          setSettingsOpen(false)
          setMenu(null)
          setSelectedId(null)
          setPanZoom(DEFAULT_VIEW)
          setMoreOpen(false)
        }
        setDragState({ active: false, hot: false })
        nearHoleRef.current = false
        setNearHole(false)
        dragDepthRef.current = 0
        setCompact(actual)
      } catch (err) {
        toast('error', `切换模式失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [toast]
  )

  const handlePickFiles = useCallback(async (): Promise<void> => {
    if (compact) {
      await requestCompact(false)
      await waitForExpanded()
    }
    try {
      const paths = await window.blackHole.pickPaths()
      if (!paths || paths.length === 0) return
      startGhosts(paths, window.innerWidth / 2, window.innerHeight - 76)
    } catch (err) {
      toast('error', `选择文件失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [compact, requestCompact, startGhosts, toast, waitForExpanded])

  // ---------------- data loading & main-process events ----------------

  useEffect(() => {
    const bh = window.blackHole
    let disposed = false
    const offs: Array<() => void> = []

    const loadAll = async (): Promise<void> => {
      try {
        const [infoRes, settingsRes, itemsRes, rec] = await Promise.all([
          bh.info(),
          bh.getSettings(),
          bh.listItems(),
          bh.getRecoveryReport()
        ])
        if (disposed) return
        setInfo(infoRes)
        setSettings(settingsRes)
        setItems(itemsRes)
        setRecovery(rec)
      } catch {
        // 下一次唤起时会重新加载
      }
    }

    const beginShow = (): void => {
      setVisible(true)
      setCompact(false)
      setShowNonce((n) => n + 1)
      setSummoning(true)
      setRecoveryDismissed(false)
      setMenu(null)
      setSettingsOpen(false)
      setConfirmTrash(null)
      setRestoreConflict(null)
      setSelectedId(null)
      setQuery('')
      setViewMode('overview')
      setActiveCategory(null)
      setPage(0)
      setPanZoom(DEFAULT_VIEW)
      panDragRef.current = null
      setPanning(false)
      setDragState({ active: false, hot: false })
      nearHoleRef.current = false
      setNearHole(false)
      setMoreOpen(false)
      dragDepthRef.current = 0
      setGhostsSafe(() => [])
      ghostByPathRef.current.clear()
      later(() => setSummoning(false), reducedMotionRef.current ? 140 : 780)
    }

    void bh.getOverlayState().then((state) => {
      if (disposed) return
      if (state.visible) {
        beginShow()
        void loadAll()
      } else {
        void loadAll()
      }
    })

    offs.push(bh.onItemsChanged((list) => setItems(list)))
    offs.push(
      bh.onSettingsChanged((s) => {
        setSettings(s)
        void bh.info().then((i) => {
          if (!disposed) setInfo(i)
        })
      })
    )
    offs.push(bh.onToast((t) => toast(t.level, t.message)))
    offs.push(bh.onIngestProgress(handleProgress))
    offs.push(bh.onIngestResult(handleResult))
    offs.push(bh.onOverlayShown(() => {
      beginShow()
      void loadAll()
    }))
    offs.push(
      bh.onOverlayHidden(() => {
        setVisible(false)
        setCompact(false)
        setSummoning(false)
        setMenu(null)
        setSettingsOpen(false)
        setConfirmTrash(null)
        setRestoreConflict(null)
        setSelectedId(null)
        setQuery('')
        setViewMode('overview')
        setActiveCategory(null)
        setPage(0)
        setPanZoom(DEFAULT_VIEW)
        panDragRef.current = null
        setPanning(false)
        setDragState({ active: false, hot: false })
        nearHoleRef.current = false
        setNearHole(false)
        setMoreOpen(false)
        dragDepthRef.current = 0
        setGhostsSafe(() => [])
        ghostByPathRef.current.clear()
      })
    )

    return () => {
      disposed = true
      offs.forEach((off) => off())
    }
  }, [handleProgress, handleResult, later, setGhostsSafe, toast])

  useEffect(() => {
    const onResize = (): void => setViewport({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const onWheel = (e: WheelEvent): void => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        target.closest('[data-scrollable], .detail-panel, .settings-panel, .context-menu, .modal-card, .search-wrap')
      ) {
        return
      }
      e.preventDefault()
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      setPanZoom((prev) => {
        const zoom = clamp(prev.zoom * Math.exp(-delta * 0.0012), 0.72, 1.55)
        return { ...prev, zoom }
      })
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [])

  // ---------------- derived layout ----------------

  const counts = useMemo(() => countByCategory(items), [items])
  const trimmedQuery = query.trim()
  const searchActive = trimmedQuery.length > 0
  const searchResults = useMemo(
    () => (searchActive ? searchItems(items, trimmedQuery) : []),
    [items, trimmedQuery, searchActive]
  )
  const inCategory = viewMode === 'category' && activeCategory !== null
  const mode: LayoutMode = searchActive ? 'search' : inCategory ? 'category' : 'overview'
  const displayItems = useMemo(() => {
    if (searchActive) return searchResults
    if (inCategory && activeCategory) return items.filter((i) => i.categoryId === activeCategory)
    return recentItems(items, 12)
  }, [searchActive, searchResults, inCategory, activeCategory, items])

  const layout = useMemo(
    () =>
      layoutOrbit({
        mode,
        items: displayItems,
        viewport,
        page: mode === 'overview' ? 0 : page
      }),
    [mode, displayItems, viewport, page]
  )

  const itemById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items])
  const cardItems = useMemo(
    () =>
      layout.cards.flatMap((placement) => {
        const item = itemById.get(placement.itemId)
        return item ? [{ placement, item }] : []
      }),
    [layout.cards, itemById]
  )
  const selectedItem = selectedId ? itemById.get(selectedId) ?? null : null
  const menuItem = menu ? itemById.get(menu.itemId) ?? null : null
  const activeCat = activeCategory ? CATEGORY_MAP[activeCategory] : null
  const center = layout.center
  const screenCenter = useMemo(
    () => ({ x: center.x + panZoom.x, y: center.y + panZoom.y }),
    [center.x, center.y, panZoom.x, panZoom.y]
  )
  const dropRadius = Math.max(layout.blackHoleRadius * 1.5, 215 * layout.scale)
  const bhSize = Math.round(1080 * layout.scale)
  const hoverRadius = layout.blackHoleRadius * 2.35
  const orbitUniforms = useMemo(() => {
    const half = bhSize / 2
    const [inner, main, outer] = layout.rings
    return {
      rx1: inner.rx / half,
      ry1: inner.ry / half,
      rx2: main.rx / half,
      ry2: main.ry / half,
      rx3: outer.rx / half,
      ry3: outer.ry / half
    }
  }, [bhSize, layout.rings])

  const onRootPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>): void => {
      const near = Math.hypot(e.clientX - screenCenter.x, e.clientY - screenCenter.y) <= hoverRadius
      if (near !== nearHoleRef.current) {
        nearHoleRef.current = near
        setNearHole(near)
      }
    },
    [screenCenter.x, screenCenter.y, hoverRadius]
  )

  const onRootPointerLeave = useCallback((): void => {
    if (nearHoleRef.current) {
      nearHoleRef.current = false
      setNearHole(false)
    }
  }, [])

  useEffect(() => {
    if (mode !== 'overview' && page > layout.totalPages - 1) {
      setPage(Math.max(0, layout.totalPages - 1))
    }
  }, [mode, page, layout.totalPages])

  useEffect(() => {
    if (selectedId && !itemById.has(selectedId)) setSelectedId(null)
  }, [selectedId, itemById])

  // ---------------- actions ----------------

  const attemptCollapse = useCallback((): void => {
    if (busyRef.current) {
      toast('info', '文件事务进行中，请稍候…')
      return
    }
    void window.blackHole.collapseOverlay().then((res) => {
      if (!res.ok) toast('info', '文件事务进行中，请稍候…')
    })
  }, [toast])

  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (settingsOpen) {
        setSettingsOpen(false)
        return
      }
      if (moreOpen) {
        setMoreOpen(false)
        return
      }
      if (menu) return
      if (restoreConflict) {
        setRestoreConflict(null)
        return
      }
      if (confirmTrash) {
        setConfirmTrash(null)
        return
      }
      if (selectedId) {
        setSelectedId(null)
        return
      }
      if (query) {
        setQuery('')
        return
      }
      attemptCollapse()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible, settingsOpen, moreOpen, menu, restoreConflict, confirmTrash, selectedId, query, attemptCollapse])

  const openOverview = useCallback((): void => {
    setViewMode('overview')
    setActiveCategory(null)
    setPage(0)
    setSelectedId(null)
    setPanZoom(DEFAULT_VIEW)
  }, [])

  const openCategory = useCallback((id: CategoryId): void => {
    setViewMode('category')
    setActiveCategory(id)
    setPage(0)
    setQuery('')
    setSelectedId(null)
    setPanZoom(DEFAULT_VIEW)
    setMoreOpen(false)
  }, [])

  const handleSelect = useCallback((id: string): void => {
    setSelectedId(id)
  }, [])

  const handleOpen = useCallback(
    async (id: string): Promise<void> => {
      try {
        const res = await window.blackHole.openItem(id)
        if (!res.ok) {
          toast('error', res.error ?? '无法打开文件')
          return
        }
        setItems(await window.blackHole.listItems())
      } catch (err) {
        toast('error', `打开失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [toast]
  )

  const handleContextMenu = useCallback((id: string, x: number, y: number): void => {
    setSelectedId(id)
    setMenu({ x, y, itemId: id })
  }, [])

  const handleRestore = useCallback(
    async (item: VaultItem, mode: RestoreMode): Promise<void> => {
      setBusy(true)
      busyRef.current = true
      try {
        const res = await window.blackHole.restoreItem(item.id, mode)
        if (res.status === 'restored') {
          toast('success', `已恢复到：${res.targetPath}`)
        } else if (res.status === 'conflict') {
          setRestoreConflict({ item, targetPath: res.targetPath })
        } else if (res.status === 'error') {
          toast('error', res.error.message)
        } else if (res.status === 'busy') {
          toast('info', '文件事务进行中，请稍候…')
        }
      } catch (err) {
        toast('error', `恢复失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setBusy(false)
        busyRef.current = false
      }
    },
    [toast]
  )

  const handleChangeCategory = useCallback(
    async (id: string, categoryId: CategoryId): Promise<void> => {
      setBusy(true)
      busyRef.current = true
      try {
        const res = await window.blackHole.changeCategory(id, categoryId)
        if (!res.ok) {
          toast('error', res.error ?? '移动分类失败')
        } else {
          toast('success', `已移动到「${categoryName(categoryId)}」`)
        }
      } catch (err) {
        toast('error', `移动分类失败：${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setBusy(false)
        busyRef.current = false
      }
    },
    [toast]
  )

  const handleUpdateTags = useCallback(
    async (id: string, tags: string[]): Promise<void> => {
      try {
        const updated = await window.blackHole.updateTags(id, tags)
        if (updated) {
          setItems((prev) => prev.map((it) => (it.id === id ? updated : it)))
        }
      } catch (err) {
        toast('error', `更新标签失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [toast]
  )

  const confirmTrashAction = async (): Promise<void> => {
    const item = confirmTrash
    if (!item) return
    setConfirmTrash(null)
    setBusy(true)
    busyRef.current = true
    try {
      const res = await window.blackHole.trashItem(item.id)
      if (res.ok) {
        toast('success', `已移入系统废纸篓：${item.displayName}`)
        setSelectedId((cur) => (cur === item.id ? null : cur))
      } else {
        toast('error', res.error ?? '移入废纸篓失败')
      }
    } catch (err) {
      toast('error', `移入废纸篓失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
      busyRef.current = false
    }
  }

  const handleMenuAction = (action: CardAction): void => {
    if (!menuItem) return
    const item = menuItem
    switch (action.type) {
      case 'open':
        void handleOpen(item.id)
        break
      case 'restoreOriginal':
        void handleRestore(item, 'original')
        break
      case 'restoreCopy':
        void handleRestore(item, 'copy')
        break
      case 'restoreNewLocation':
        void handleRestore(item, 'newLocation')
        break
      case 'changeCategory':
        void handleChangeCategory(item.id, action.categoryId)
        break
      case 'showCategory':
        openCategory(item.categoryId)
        break
      case 'reveal':
        void window.blackHole.revealItem(item.id)
        break
      case 'trash':
        setConfirmTrash(item)
        break
    }
  }

  const handleSettingsUpdate = useCallback(
    async (patch: Partial<AppSettings>) => {
      const res = await window.blackHole.updateSettings(patch)
      if (res.settings) setSettings(res.settings)
      try {
        setInfo(await window.blackHole.info())
      } catch {
        // ignore
      }
      if (!res.ok && patch.shortcut === undefined) {
        toast('error', res.error ?? '更新设置失败')
      }
      return res
    },
    [toast]
  )

  const handleChooseVault = useCallback(async () => {
    const res = await window.blackHole.chooseVaultLocation()
    if (res.ok) {
      try {
        const [s, i, list] = await Promise.all([
          window.blackHole.getSettings(),
          window.blackHole.info(),
          window.blackHole.listItems()
        ])
        setSettings(s)
        setInfo(i)
        setItems(list)
      } catch {
        // ignore
      }
      toast('success', `Vault 已迁移到：${res.vaultRoot ?? ''}`)
    }
    return res
  }, [toast])

  // ---------------- drag & drop ----------------

  const isHot = useCallback(
    (clientX: number, clientY: number): boolean =>
      compact || Math.hypot(clientX - screenCenter.x, clientY - screenCenter.y) <= dropRadius,
    [compact, screenCenter.x, screenCenter.y, dropRadius]
  )

  const hasFiles = (e: ReactDragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files')

  const onDragEnter = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current += 1
    setDragState({ active: true, hot: isHot(e.clientX, e.clientY) })
  }

  const onDragOver = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const hot = isHot(e.clientX, e.clientY)
    setDragState((prev) => (prev.active && prev.hot === hot ? prev : { active: true, hot }))
  }

  const onDragLeave = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragState({ active: false, hot: false })
  }

  const onDrop = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = 0
    const hot = isHot(e.clientX, e.clientY)
    setDragState({ active: false, hot: false })
    if (!hot) {
      toast('info', '请把文件拖到黑洞中心再松手')
      return
    }
    const files = Array.from(e.dataTransfer.files ?? [])
    const paths: string[] = []
    for (const f of files) {
      const p = window.blackHole.getPathForFile(f)
      if (p && !paths.includes(p)) paths.push(p)
    }
    if (paths.length === 0) {
      toast('error', '未能读取拖入的文件路径')
      return
    }
    if (compact) {
      void (async () => {
        await requestCompact(false)
        await waitForExpanded()
        startGhosts(paths, window.innerWidth / 2, window.innerHeight - 76)
      })()
      return
    }
    startGhosts(paths, e.clientX, e.clientY)
  }

  // ---------------- backdrop pan & blank click ----------------

  const onBackdropPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (target && target.closest('.file-card-wrap, .orbit-card-slot, .bottom-dock')) return
    setMoreOpen(false)
    panDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      panX: panZoom.x,
      panY: panZoom.y,
      moved: false
    }
    setPanning(true)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const onBackdropPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = panDragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.hypot(dx, dy) < 5) return
    d.moved = true
    setPanZoom((prev) => ({ ...prev, x: d.panX + dx, y: d.panY + dy }))
  }

  const endPan = (e: ReactPointerEvent<HTMLDivElement>, allowCollapse: boolean): void => {
    const d = panDragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    panDragRef.current = null
    setPanning(false)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (allowCollapse && !d.moved) attemptCollapse()
  }

  // ---------------- render ----------------

  const draggingGhosts = ghosts.some((g) => g.phase === 'flying' || g.phase === 'holding')
  const viewIsZoomed = panZoom.x !== 0 || panZoom.y !== 0 || panZoom.zoom !== 1

  if (compact) {
    return (
      <div
        className={`overlay-root compact${dragState.active ? ' drag-active' : ''}`}
        data-visible={visible}
        data-compact="true"
        data-testid="overlay-root"
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <div className="compact-bar" data-testid="compact-bar">
          <span className="brand-dot" aria-hidden="true" />
          <span className="compact-title">桌面黑洞</span>
          <span className="compact-hint">
            {dragState.active ? '松手，自动展开并收纳' : '把文件或文件夹拖到这里'}
          </span>
          <button
            type="button"
            className="compact-btn"
            onClick={() => void handlePickFiles()}
            data-testid="compact-pick"
          >
            选择文件…
          </button>
          <button
            type="button"
            className="compact-btn primary"
            onClick={() => void requestCompact(false)}
            data-testid="compact-expand"
          >
            展开
          </button>
          <button
            type="button"
            className="compact-close"
            onClick={attemptCollapse}
            aria-label="收起黑洞"
            data-testid="overlay-close"
          >
            ✕
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`overlay-root${nearHole ? ' near-hole' : ''}${reducedMotion ? ' reduced-motion' : ''}`}
      data-visible={visible}
      data-testid="overlay-root"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onPointerMove={onRootPointerMove}
      onPointerLeave={onRootPointerLeave}
    >
      <div
        className={`overlay-backdrop${panning ? ' panning' : ''}`}
        onPointerDown={onBackdropPointerDown}
        onPointerMove={onBackdropPointerMove}
        onPointerUp={(e) => endPan(e, true)}
        onPointerCancel={(e) => endPan(e, false)}
        data-testid="overlay-backdrop"
      >
        <div
          className="scene-layer"
          style={{
            transform: `translate(${panZoom.x}px, ${panZoom.y}px) scale(${panZoom.zoom})`,
            transformOrigin: `${center.x}px ${center.y}px`
          }}
        >
          <div
            className="blackhole-glow"
            style={{
              left: center.x - layout.blackHoleRadius * 2.4,
              top: center.y - layout.blackHoleRadius * 2.4,
              width: layout.blackHoleRadius * 4.8,
              height: layout.blackHoleRadius * 4.8
            }}
          />
          <div
            className="blackhole-shadow"
            style={{
              left: center.x - layout.blackHoleRadius * 1.28,
              top: center.y - layout.blackHoleRadius * 1.28,
              width: layout.blackHoleRadius * 2.56,
              height: layout.blackHoleRadius * 2.56
            }}
          />
          <div
            className={`drop-zone${dragState.active ? ' active' : ''}${dragState.hot ? ' hot' : ''}`}
            style={{
              left: center.x - dropRadius,
              top: center.y - dropRadius,
              width: dropRadius * 2,
              height: dropRadius * 2
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: center.x - bhSize / 2,
              top: center.y - bhSize / 2,
              width: bhSize,
              height: bhSize,
              zIndex: 2,
              pointerEvents: 'none'
            }}
          >
            <BlackHoleCanvas
              active={visible}
              size={bhSize}
              dropActive={dragState.active && dragState.hot}
              pullActive={dragState.hot || draggingGhosts}
              hoverActive={nearHole}
              orbit={orbitUniforms}
              effect={effect}
            />
          </div>

          {cardItems.map(({ item, placement }) => (
            <FileCard
              key={item.id}
              item={item}
              placement={placement}
              center={center}
              selected={selectedId === item.id}
              reducedMotion={reducedMotion}
              onSelect={handleSelect}
              onOpen={handleOpen}
              onContextMenu={handleContextMenu}
            />
          ))}

          {summoning && (
            <div
              key={`lens-${showNonce}`}
              className="summon-lens"
              style={{
                left: center.x - layout.blackHoleRadius,
                top: center.y - layout.blackHoleRadius,
                width: layout.blackHoleRadius * 2,
                height: layout.blackHoleRadius * 2
              }}
            />
          )}
          {flash && (
            <div
              key={`flash-${flash.key}`}
              className={`horizon-flash ${flash.type}`}
              style={{
                left: center.x - layout.blackHoleRadius * 0.95,
                top: center.y - layout.blackHoleRadius * 0.95,
                width: layout.blackHoleRadius * 1.9,
                height: layout.blackHoleRadius * 1.9
              }}
            />
          )}
          {flash && flash.type === 'success' && (
            <div
              key={`pulse-${flash.key}`}
              className="orbit-pulse"
              data-testid="orbit-pulse"
              style={{
                left: center.x - layout.rings[1].rx,
                top: center.y - layout.rings[1].ry,
                width: layout.rings[1].rx * 2,
                height: layout.rings[1].ry * 2
              }}
            />
          )}
        </div>
      </div>

      <header className="overlay-topbar glass">
        <div className="search-wrap">
          <span className="search-icon" aria-hidden="true">
            ⌕
          </span>
          <input
            className="search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(0)
              setSelectedId(null)
              setMoreOpen(false)
            }}
            placeholder="搜索文件名、标签、分类…"
            aria-label="搜索归档文件"
            spellCheck={false}
            data-testid="search-input"
          />
          {searchActive && (
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              onClick={() => setQuery('')}
              aria-label="清空搜索"
            >
              ✕
            </button>
          )}
        </div>
        {searchActive && <span className="search-count">{layout.totalItems} 个结果</span>}
        <button
          type="button"
          className="icon-btn topbar-ghost-btn"
          onClick={() => void requestCompact(true)}
          aria-label="收纳条"
          title="收起为顶部小收纳条，不遮挡桌面和访达"
          data-testid="compact-toggle"
        >
          ▭
        </button>
        <button
          type="button"
          className="icon-btn topbar-ghost-btn"
          onClick={() => setSettingsOpen(true)}
          aria-label="设置"
          title="设置"
          data-testid="open-settings"
        >
          ⚙
        </button>
        <button
          type="button"
          className="icon-btn topbar-ghost-btn"
          onClick={attemptCollapse}
          aria-label="收起黑洞"
          title="收起（Esc）"
          data-testid="overlay-close"
        >
          ✕
        </button>
      </header>

      {(inCategory && activeCat && !searchActive) || searchActive ? (
        <div className="view-header" data-testid="view-header">
          {searchActive ? (
            <>
              <span>
                搜索「{trimmedQuery}」· {layout.totalItems} 个结果
              </span>
              <button type="button" className="view-pill" onClick={() => setQuery('')}>
                清除搜索
              </button>
            </>
          ) : (
            <>
              <button type="button" className="view-pill" onClick={openOverview} data-testid="back-overview">
                ← 返回概览
              </button>
              <span>
                {activeCat ? `${categoryName(activeCat.id)} · ` : ''}
                {layout.totalItems} 个文件
              </span>
            </>
          )}
        </div>
      ) : null}

      {recovery && recovery.needsReview.length > 0 && !recoveryDismissed && (
        <div className="recovery-banner" data-testid="recovery-banner">
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>{recovery.needsReview.length} 个未完成事务需要人工确认</strong>
            <div>
              自动恢复已完成 {recovery.recovered} 项{recovery.failed > 0 ? `，失败 ${recovery.failed} 项` : ''}
              。以下事务保留了两份文件，请检查后手动处理：
            </div>
            <ul className="recovery-list">
              {recovery.needsReview.slice(0, 3).map((r) => (
                <li key={r.opId} title={`${r.sourcePath}\n${r.targetPath}`}>
                  {r.message}
                </li>
              ))}
              {recovery.needsReview.length > 3 && <li>…还有 {recovery.needsReview.length - 3} 项</li>}
            </ul>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setRecoveryDismissed(true)}>
            知道了
          </button>
        </div>
      )}

      {items.length === 0 && !searchActive && (
        <div className="empty-hint" data-testid="empty-hint">
          <strong>黑洞里还没有文件</strong>
          把文件或文件夹拖到黑洞中心即可归档；也可以点底部「＋」选择文件，或切到「收纳条」后继续从桌面/Finder 拖入。
        </div>
      )}
      {items.length > 0 && layout.totalItems === 0 && !searchActive && (
        <div className="empty-hint" data-testid="empty-hint">这个分类里还没有文件</div>
      )}
      {searchActive && layout.totalItems === 0 && (
        <div className="empty-hint" data-testid="empty-hint">
          <strong>没有找到匹配「{trimmedQuery}」的文件</strong>
          试试文件名、标签、扩展名或分类名称
        </div>
      )}

      {layout.totalPages > 1 && (
        <div className="pager" data-testid="pager">
          <button
            type="button"
            className="pager-btn"
            onClick={() => setPage(Math.max(0, layout.page - 1))}
            disabled={layout.page <= 0}
            aria-label="上一页"
          >
            ‹
          </button>
          <span className="pager-info">
            第 {layout.page + 1} / {layout.totalPages} 页 · {layout.totalItems} 项
          </span>
          <button
            type="button"
            className="pager-btn"
            onClick={() => setPage(Math.min(layout.totalPages - 1, layout.page + 1))}
            disabled={layout.page >= layout.totalPages - 1}
            aria-label="下一页"
          >
            ›
          </button>
        </div>
      )}

      {viewIsZoomed && (
        <button type="button" className="reset-view" onClick={() => setPanZoom(DEFAULT_VIEW)} data-testid="reset-view">
          重置视图
        </button>
      )}

      {dragState.active && (
        <div
          className={`drop-hint${dragState.hot ? ' hot' : ''}`}
          style={{ left: screenCenter.x, top: screenCenter.y + dropRadius + 16 }}
          data-testid="drop-hint"
        >
          {dragState.hot ? '松手，让黑洞收纳这些文件' : '把文件拖到黑洞中心'}
        </div>
      )}

      <nav className="bottom-dock glass" data-testid="bottom-dock" aria-label="收纳与分类">
        <div className="dock-drag-hint">
          <span className="dock-spark" aria-hidden="true">
            ✦
          </span>
          <span>拖拽文件到黑洞中心</span>
        </div>
        <button
          type="button"
          className="dock-plus"
          onClick={() => void handlePickFiles()}
          title="从访达/资源管理器选择文件或文件夹"
          aria-label="选择文件"
          data-testid="pick-files"
        >
          ＋
        </button>
        <span className="dock-divider" aria-hidden="true" />
        <div className="dock-cats">
          {DOCK_CATEGORY_IDS.map((id) => {
            const cat = CATEGORY_MAP[id]
            if (!cat) return null
            const active = inCategory && !searchActive && activeCat?.id === id
            return (
              <button
                key={id}
                type="button"
                className={`dock-cat${active ? ' active' : ''}`}
                onClick={() => openCategory(id)}
                title={`${cat.name} · ${counts[id] ?? 0} 个文件`}
                data-testid="category-entry"
                data-category={id}
              >
                <TypeIcon categoryId={id} size={24} />
                <span>{DOCK_LABELS[id] ?? cat.name}</span>
              </button>
            )
          })}
          <div className="dock-more-wrap">
            <button
              type="button"
              className={`dock-cat${moreOpen ? ' active' : ''}`}
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              title="更多分类"
              data-testid="more-categories"
            >
              <span className="dock-more-dots" aria-hidden="true">
                ⋯
              </span>
              <span>更多</span>
            </button>
            {moreOpen && (
              <div className="dock-more-menu glass" role="menu" data-testid="more-categories-menu">
                {CATEGORIES.map((cat) => {
                  const active = inCategory && !searchActive && activeCat?.id === cat.id
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="menuitem"
                      className={`dock-more-item${active ? ' active' : ''}`}
                      onClick={() => openCategory(cat.id)}
                      data-testid="more-category-entry"
                      data-category={cat.id}
                    >
                      <TypeIcon categoryId={cat.id} size={22} />
                      <span className="dock-more-name">{cat.name}</span>
                      <span className="dock-more-count">{counts[cat.id] ?? 0}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </nav>

      {selectedItem && (
        <DetailPanel
          item={selectedItem}
          categories={CATEGORIES}
          busy={busy}
          onClose={() => setSelectedId(null)}
          onOpen={() => void handleOpen(selectedItem.id)}
          onRestoreOriginal={() => void handleRestore(selectedItem, 'original')}
          onReveal={() => void window.blackHole.revealItem(selectedItem.id)}
          onChangeCategory={(cat) => void handleChangeCategory(selectedItem.id, cat)}
          onUpdateTags={(tags) => void handleUpdateTags(selectedItem.id, tags)}
        />
      )}

      {menu && menuItem && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          item={menuItem}
          categories={CATEGORIES}
          onAction={handleMenuAction}
          onClose={() => setMenu(null)}
        />
      )}

      {confirmTrash && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            e.stopPropagation()
            setConfirmTrash(null)
          }}
          data-testid="trash-dialog"
        >
          <div className="modal-card glass" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-title">🗑 移入废纸篓？</div>
            <div className="modal-text">
              将把「{confirmTrash.displayName}」移入系统废纸篓，并从黑洞中移除。之后可从系统废纸篓中找回。
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmTrash(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void confirmTrashAction()}
                data-testid="confirm-trash"
              >
                移入废纸篓
              </button>
            </div>
          </div>
        </div>
      )}

      {restoreConflict && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            e.stopPropagation()
            setRestoreConflict(null)
          }}
          data-testid="restore-conflict"
        >
          <div className="modal-card glass" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-title">⚠ 目标位置已存在同名文件</div>
            <div className="modal-text">
              无法直接恢复「{restoreConflict.item.displayName}」，因为以下位置已有同名项目：
            </div>
            <div className="modal-path">{restoreConflict.targetPath}</div>
            <div className="modal-text">你可以将其恢复为副本（自动改名，保留现有文件），或重新选择其他文件夹。</div>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setRestoreConflict(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const it = restoreConflict.item
                  setRestoreConflict(null)
                  void handleRestore(it, 'newLocation')
                }}
              >
                选择新位置…
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const it = restoreConflict.item
                  setRestoreConflict(null)
                  void handleRestore(it, 'copy')
                }}
                data-testid="conflict-restore-copy"
              >
                恢复为副本
              </button>
            </div>
          </div>
        </div>
      )}

      {settingsOpen && settings && info && (
        <SettingsPanel
          settings={settings}
          info={info}
          onClose={() => setSettingsOpen(false)}
          onUpdate={handleSettingsUpdate}
          onChooseVault={handleChooseVault}
          onOpenVault={() => void window.blackHole.openVaultFolder()}
        />
      )}

      <IngestLayer ghosts={ghosts} center={screenCenter} reducedMotion={reducedMotion} />

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  )
}
