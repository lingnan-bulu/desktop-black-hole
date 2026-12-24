import { useEffect, useRef, useState } from 'react'
import type { AppInfo, AppSettings, SettingsUpdateResult, ShortcutStatus } from '@shared/types'
import type { VaultLocationResult } from '@shared/api'
import { eventToAccelerator, formatAccelerator } from '../lib/shortcut'

interface Props {
  settings: AppSettings
  info: AppInfo
  onClose: () => void
  onUpdate: (patch: Partial<AppSettings>) => Promise<SettingsUpdateResult>
  onChooseVault: () => Promise<VaultLocationResult>
  onOpenVault: () => void
}

const AUTO_HIDE_OPTIONS = [
  { value: 8000, label: '8 秒' },
  { value: 15000, label: '15 秒' },
  { value: 30000, label: '30 秒' },
  { value: 60000, label: '60 秒' }
]

export default function SettingsPanel({
  settings,
  info,
  onClose,
  onUpdate,
  onChooseVault,
  onOpenVault
}: Props): JSX.Element {
  const [recording, setRecording] = useState(false)
  const [shortcutError, setShortcutError] = useState<string | null>(info.shortcutError ?? null)
  const [vaultBusy, setVaultBusy] = useState(false)
  const [vaultError, setVaultError] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const recordingRef = useRef(false)

  useEffect(() => {
    recordingRef.current = recording
  }, [recording])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!recordingRef.current) return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        setRecording(false)
        setHint(null)
        return
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
        setHint('请再按下一个字母或数字键完成组合')
        return
      }
      const acc = eventToAccelerator(e, info.isMac)
      if (!acc) {
        setHint('快捷键至少需要包含 Ctrl / Alt / ⌘ 中的一个修饰键')
        return
      }
      setHint(null)
      setRecording(false)
      void onUpdate({ shortcut: acc }).then((res) => {
        if (res.ok) {
          setShortcutError(null)
        } else {
          setShortcutError(res.error ?? '快捷键注册失败')
        }
      })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [info.isMac, onUpdate])

  const shortcutStatus: ShortcutStatus = {
    accelerator: settings.shortcut,
    registered: info.shortcutRegistered && !shortcutError,
    error: shortcutError ?? info.shortcutError
  }

  const handleChooseVault = async (): Promise<void> => {
    setVaultError(null)
    setVaultBusy(true)
    try {
      const res = await onChooseVault()
      if (!res.ok && !res.cancelled) {
        setVaultError(res.error ?? '更换 Vault 位置失败')
      }
    } finally {
      setVaultBusy(false)
    }
  }

  const handleAutoHide = async (ms: number): Promise<void> => {
    const res = await onUpdate({ autoHideRopeMs: ms })
    if (!res.ok) setVaultError(res.error ?? '更新失败')
  }

  return (
    <div
      className="settings-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        onClose()
      }}
      data-testid="settings-panel"
    >
      <div className="settings-panel glass" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <div>
            <div className="settings-title">设置</div>
            <div className="settings-sub">桌面黑洞 · v{info.version}</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭设置">
            ✕
          </button>
        </div>

        <section className="settings-section">
          <div className="detail-label">全局快捷键</div>
          <div className="settings-row">
            <div className="shortcut-display mono" data-testid="shortcut-display">
              {formatAccelerator(settings.shortcut, info.isMac)}
            </div>
            <button
              type="button"
              className={`btn btn-sm${recording ? ' btn-primary' : ''}`}
              onClick={() => {
                setHint(null)
                setRecording((v) => !v)
              }}
              data-testid="shortcut-record"
            >
              {recording ? '请按下新快捷键…' : '重新设置'}
            </button>
          </div>
          {recording && <div className="settings-hint">按下新的组合键，按 Esc 取消。</div>}
          {hint && <div className="settings-hint">{hint}</div>}
          {!recording && !shortcutStatus.registered && (
            <div className="settings-warn">
              {shortcutStatus.error
                ? `快捷键不可用：${shortcutStatus.error}`
                : '快捷键未能注册，可能已被其他应用占用，请更换。'}
            </div>
          )}
          {!recording && shortcutStatus.registered && (
            <div className="settings-ok">快捷键已生效 · 默认建议 {info.shortcutSuggestion}</div>
          )}
        </section>

        <section className="settings-section">
          <div className="detail-label">Vault 存储位置</div>
          <div className="vault-path mono" title={settings.vaultRoot}>
            {settings.vaultRoot}
          </div>
          <div className="settings-row">
            <button type="button" className="btn btn-sm" onClick={onOpenVault}>
              打开 Vault 文件夹
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleChooseVault()}
              disabled={vaultBusy}
            >
              {vaultBusy ? '迁移中…' : '更换位置…'}
            </button>
          </div>
          <div className="settings-hint">更换位置时需选择一个空文件夹，现有 Vault 会整体迁移过去。</div>
          {vaultError && <div className="settings-warn">{vaultError}</div>}
        </section>

        <section className="settings-section">
          <div className="detail-label">黑洞显示屏幕</div>
          <select
            className="detail-select"
            value={settings.displayPreference}
            onChange={(e) =>
              void onUpdate({
                displayPreference: e.target.value as AppSettings['displayPreference']
              })
            }
            aria-label="显示屏幕偏好"
          >
            <option value="cursor">鼠标所在屏幕</option>
            <option value="primary">主屏幕</option>
            <option value="last">上次使用的屏幕</option>
          </select>
        </section>

        <section className="settings-section">
          <div className="detail-label">悬浮吊坠自动隐藏</div>
          <select
            className="detail-select"
            value={settings.autoHideRopeMs}
            onChange={(e) => void handleAutoHide(Number(e.target.value))}
            aria-label="吊坠自动隐藏时间"
          >
            {AUTO_HIDE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <div className="settings-hint">鼠标移开后，吊坠在此时间后自动收起，节省桌面空间。</div>
        </section>

        <section className="settings-section settings-about">
          <div className="detail-label">关于</div>
          <div className="settings-hint">
            所有文件仅保存在本机 Vault 中，不会上传到网络。归档时文件会被真实移动到 Vault，
            可随时恢复到原位置。
          </div>
          <div className="settings-hint">平台：{info.platform === 'darwin' ? 'macOS' : 'Windows'}</div>
        </section>
      </div>
    </div>
  )
}
