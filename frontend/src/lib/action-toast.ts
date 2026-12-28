import { toast } from "sonner"

interface ToastAction {
  label: string
  onClick: () => void | Promise<void>
}

interface PersistentToastOptions {
  message: string
  description?: string
  action?: ToastAction
  cancel?: ToastAction
}

const active = new Set<string | number>()
const persistentToastDuration = 6000

/** Dismiss every persistent action toast still on screen. */
export function dismissPersistentToasts() {
  for (const id of active) {
    toast.dismiss(id)
  }
  active.clear()
}

/**
 * Show a destructive-action toast with an undo action. It auto-dismisses
 * after the undo window so users never need to click dismiss.
 */
export function persistentToast({
  message,
  description,
  action,
  cancel,
}: PersistentToastOptions) {
  let id: string | number = ""
  const run = (handler: ToastAction) => {
    active.delete(id)
    toast.dismiss(id)
    void Promise.resolve(handler.onClick()).catch((failure: unknown) => {
      toast.error(String(failure))
    })
  }
  id = toast(message, {
    description,
    duration: persistentToastDuration,
    closeButton: true,
    action: action
      ? { label: action.label, onClick: () => run(action) }
      : undefined,
    cancel: cancel
      ? { label: cancel.label, onClick: () => run(cancel) }
      : undefined,
  })
  active.add(id)
  window.setTimeout(() => active.delete(id), persistentToastDuration + 500)
  return id
}
