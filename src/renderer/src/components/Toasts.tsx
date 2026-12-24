import { AnimatePresence, motion } from 'framer-motion'

export interface ToastItem {
  id: number
  level: 'info' | 'success' | 'error'
  message: string
}

interface Props {
  toasts: ToastItem[]
  onDismiss: (id: number) => void
}

export default function Toasts({ toasts, onDismiss }: Props): JSX.Element {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.button
            key={t.id}
            type="button"
            className={`toast glass toast-${t.level}`}
            initial={{ opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ duration: 0.22 }}
            onClick={() => onDismiss(t.id)}
            title="点击关闭"
            data-testid="toast"
          >
            <span className="toast-icon">{t.level === 'success' ? '✓' : t.level === 'error' ? '!' : 'i'}</span>
            <span className="toast-msg">{t.message}</span>
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  )
}
