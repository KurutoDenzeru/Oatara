import { toast } from "sonner"

let pending: ReturnType<typeof setTimeout> | null = null

/** Shows a success toast only after typing pauses, so saves stay quiet. */
export function toastSuccessDelayed(
  message: string,
  options?: { id?: string; description?: string },
  delayMs = 1500
) {
  if (pending) {
    clearTimeout(pending)
  }
  pending = setTimeout(() => {
    pending = null
    toast.success(message, options)
  }, delayMs)
}

export function cancelDelayedToast() {
  if (pending) {
    clearTimeout(pending)
    pending = null
  }
}
