import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react"

/** Composer grows to six lines, then scrolls. */
const MAX_COMPOSER_HEIGHT = 132

type ComposerTextareaProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value"
> & {
  value: string
  maxHeight?: number
}

/**
 * Single-line textarea that grows with its content up to a fixed maximum
 * height. Enter submits the surrounding form; Shift+Enter inserts a newline.
 */
export const ComposerTextarea = forwardRef<
  HTMLTextAreaElement,
  ComposerTextareaProps
>(function ComposerTextarea(
  { value, maxHeight = MAX_COMPOSER_HEIGHT, className, onKeyDown, ...props },
  forwardedRef
) {
  const nodeRef = useRef<HTMLTextAreaElement | null>(null)
  const setRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      nodeRef.current = node
      if (typeof forwardedRef === "function") {
        forwardedRef(node)
      } else if (forwardedRef) {
        forwardedRef.current = node
      }
    },
    [forwardedRef]
  )

  useLayoutEffect(() => {
    const node = nodeRef.current
    if (!node || node.scrollHeight <= 0) {
      return
    }
    node.style.height = "auto"
    const next = Math.min(node.scrollHeight, maxHeight)
    node.style.height = `${next}px`
    node.style.overflowY =
      value.length > 0 && node.scrollHeight > maxHeight ? "auto" : "hidden"
  }, [maxHeight, value])

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event)
    if (
      event.defaultPrevented ||
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return
    }
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  return (
    <textarea
      ref={setRef}
      rows={1}
      value={value}
      onKeyDown={handleKeyDown}
      className={`resize-none ${className ?? ""}`}
      {...props}
    />
  )
})
