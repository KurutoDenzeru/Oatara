import { useEffect, useRef } from "react"
import type { ReactNode } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export interface SelectionToastAction {
  label: string
  onClick: () => void
  variant?: "default" | "destructive" | "outline" | "ghost"
  icon?: ReactNode
  disabled?: boolean
}

interface SelectionToastOptions {
  id: string
  /** Empty string dismisses the toast. */
  message: string
  cancelLabel: string
  selectAll?: {
    label: string
    onClick: () => void
    disabled?: boolean
  }
  actions: SelectionToastAction[]
  onCancel: () => void
}

/**
 * Show the active selection as a persistent Sonner toast with its actions.
 * Call with an empty message when nothing is selected.
 */
export function useSelectionToast({
  id,
  message,
  cancelLabel,
  selectAll,
  actions,
  onCancel,
}: SelectionToastOptions) {
  const latest = useRef({ selectAll, actions, onCancel })
  useEffect(() => {
    latest.current = { selectAll, actions, onCancel }
  })
  const signature = [
    selectAll ? `${selectAll.label}:${selectAll.disabled ? 1 : 0}` : "",
    ...actions.map((action) => `${action.label}:${action.disabled ? 1 : 0}`),
  ].join("|")
  useEffect(() => {
    if (!message) {
      toast.dismiss(id)
      return
    }
    toast.custom(
      (toastId) => (
        <TooltipProvider delayDuration={300}>
          <div
            key={signature}
            className="flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-2 rounded-xl border border-border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg"
          >
            <span className="shrink-0 font-medium whitespace-nowrap">
              {message}
            </span>
            <span className="flex-1" />
            <div className="ms-auto flex flex-wrap items-center justify-end gap-1.5">
              {latest.current.selectAll ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={latest.current.selectAll.disabled}
                  className="shrink-0 rounded-full whitespace-nowrap"
                  onClick={latest.current.selectAll.onClick}
                >
                  {latest.current.selectAll.label}
                </Button>
              ) : null}
              {latest.current.actions.map((action) => {
                if (!action.icon) {
                  return (
                    <Button
                      key={action.label}
                      size="sm"
                      variant={action.variant ?? "outline"}
                      disabled={action.disabled}
                      className="shrink-0 rounded-full whitespace-nowrap"
                      onClick={action.onClick}
                    >
                      {action.label}
                    </Button>
                  )
                }
                return (
                  <Tooltip key={action.label}>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant={action.variant ?? "outline"}
                        disabled={action.disabled}
                        aria-label={action.label}
                        className="shrink-0"
                        onClick={action.onClick}
                      >
                        {action.icon}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{action.label}</TooltipContent>
                  </Tooltip>
                )
              })}
              <Button
                size="sm"
                variant="ghost"
                className="shrink-0 rounded-full whitespace-nowrap"
                onClick={() => {
                  toast.dismiss(toastId)
                  latest.current.onCancel()
                }}
              >
                {cancelLabel}
              </Button>
            </div>
          </div>
        </TooltipProvider>
      ),
      { id, duration: Infinity, unstyled: true }
    )
  }, [id, message, cancelLabel, signature])
  useEffect(
    () => () => {
      toast.dismiss(id)
    },
    [id]
  )
}
