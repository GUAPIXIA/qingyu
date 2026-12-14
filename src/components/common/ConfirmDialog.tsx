import { useState, type ReactNode } from 'react'
import { Modal } from './Modal'

interface ConfirmDialogProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  title: string
  message: ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
  confirmBusyText?: string
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  confirmBusyText = '处理中…',
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleConfirm = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={title} width="sm" dismissible={!busy}>
      <div className="text-sm text-tavern-text-soft leading-relaxed">{message}</div>
      {error && (
        <p className="mt-3 text-xs text-tavern-danger" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 mt-6">
        {/* 修复 M2：默认按钮（Enter/初始焦点）—— 非破坏性确认落在主按钮；
            破坏性确认落在「取消」，Enter 不会触发删除（buttons.md › Role） */}
        <button className="btn-secondary" onClick={onClose} disabled={busy} {...(danger ? { 'data-modal-primary': true } : {})}>
          {cancelText}
        </button>
        <button
          className={danger ? 'btn-danger' : 'btn-primary'}
          onClick={handleConfirm}
          disabled={busy}
          {...(!danger ? { 'data-modal-primary': true } : {})}
        >
          {busy ? confirmBusyText : confirmText}
        </button>
      </div>
    </Modal>
  )
}
