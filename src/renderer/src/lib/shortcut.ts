const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'CapsLock', 'AltGraph'])

const CODE_MAP: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`'
}

export function eventToAccelerator(e: KeyboardEvent, isMac: boolean): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null
  let key: string | null = null
  const code = e.code
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code
  else if (CODE_MAP[code]) key = CODE_MAP[code]
  else if (e.key.length === 1 && e.key !== ' ') key = e.key.toUpperCase()
  if (!key) return null

  const mods: string[] = []
  if (e.ctrlKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push(isMac ? 'Command' : 'Super')
  // 至少一个非 Shift 修饰键，避免拦截正常输入
  const hasStrongModifier = e.ctrlKey || e.altKey || e.metaKey
  if (!hasStrongModifier) return null
  return [...mods, key].join('+')
}

export function formatAccelerator(accelerator: string, isMac: boolean): string {
  if (!accelerator) return ''
  return accelerator
    .split('+')
    .map((part) => {
      const p = part.trim()
      if (p === 'Control') return isMac ? '⌃ Control' : 'Ctrl'
      if (p === 'Alt') return isMac ? '⌥ Option' : 'Alt'
      if (p === 'Shift') return isMac ? '⇧ Shift' : 'Shift'
      if (p === 'Command' || p === 'CommandOrControl') return isMac ? '⌘ Command' : 'Ctrl'
      if (p === 'Super' || p === 'Meta') return isMac ? '⌘ Command' : 'Win'
      return p
    })
    .join(' + ')
}
