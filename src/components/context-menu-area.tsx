import {
  cloneElement,
  isValidElement,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import type { ContextMenuEntry } from "@/lib/api"
import { hasSelection, isEditableTarget } from "@/lib/native-menu"
import {
  nativeMenusSupported,
  popupContextMenu,
} from "@/lib/native-context-menu"

/**
 * One menu spec, two renderers: a real NSMenu or Win32 menu on macOS and
 * Windows, the Radix DOM menu everywhere else. `onPick` gets the entry id.
 * The child must be a single element; its props pass through untouched.
 */
export function ContextMenuArea({
  entries,
  onPick,
  children,
}: {
  entries: ContextMenuEntry[]
  onPick: (id: string) => void
  children: ReactNode
}) {
  if (!nativeMenusSupported()) {
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent>
          {entries.map((entry, index) =>
            entry.separator ? (
              <ContextMenuSeparator key={`separator-${index}`} />
            ) : (
              <ContextMenuItem
                key={entry.id}
                disabled={entry.disabled}
                variant={entry.destructive ? "destructive" : undefined}
                onSelect={() => onPick(entry.id)}
              >
                {entry.label}
              </ContextMenuItem>
            )
          )}
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  if (!isValidElement(children)) {
    return <>{children}</>
  }
  return cloneElement(children as ReactElement<Record<string, unknown>>, {
    onContextMenu: (event: MouseEvent) => {
      // Editable text and selected text keep the webview's own menu, where
      // paste, spelling, Copy, and Look Up live.
      if (isEditableTarget(event.target) || hasSelection()) {
        return
      }
      event.preventDefault()
      void popupContextMenu(entries).then((id) => {
        if (id !== null) {
          onPick(id)
        }
      })
    },
  })
}
