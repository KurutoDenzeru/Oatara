import { cn } from "@/lib/utils"

/**
 * The Muesli mark: a narrow capital M over a bowl. The geometry matches the app
 * icon, so the sidebar and the Dock show the same shape. It inherits the text
 * color, which keeps it legible in both themes.
 */
export function MuesliMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
      className={cn("size-4", className)}
    >
      <g transform="translate(512 660) scale(1.5) translate(-522 -690)">
        <path
          className="muesli-stroke"
          pathLength={1}
          d="M384 600 V430 L522 548 L660 430 V600"
          fill="none"
          stroke="currentColor"
          strokeWidth="96"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          className="muesli-bowl"
          d="M232 650 H812 C812 762 722 826 522 826 C322 826 232 762 232 650 Z"
          fill="currentColor"
        />
      </g>
    </svg>
  )
}
