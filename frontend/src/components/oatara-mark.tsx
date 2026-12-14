import { cn } from "@/lib/utils"

/**
 * The app mark: three pointed oat grains drooping from branchlets. The geometry
 * matches the app icon, so the sidebar and the Dock show the same shape. It
 * inherits the text color, which keeps it legible in both themes.
 */
export function OataraMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
      className={cn("size-4", className)}
    >
      <g transform="translate(512 512) scale(1.55) translate(-512 -567)">
        <path
          d="M512 700 L456 458 M512 700 L568 458"
          stroke="currentColor"
          strokeWidth="13"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M0 -165 C42 -80 74 30 62 105 C50 150 24 168 0 168 C-24 168 -50 150 -62 105 C-74 30 -42 -80 0 -165 Z"
          transform="translate(330 560) rotate(-130)"
          fill="currentColor"
        />
        <path
          d="M0 -165 C42 -80 74 30 62 105 C50 150 24 168 0 168 C-24 168 -50 150 -62 105 C-74 30 -42 -80 0 -165 Z"
          transform="translate(694 560) rotate(130)"
          fill="currentColor"
        />
        <path
          d="M0 -165 C42 -80 74 30 62 105 C50 150 24 168 0 168 C-24 168 -50 150 -62 105 C-74 30 -42 -80 0 -165 Z"
          transform="translate(512 500)"
          fill="currentColor"
        />
        <path
          d="M512 800 V690"
          stroke="currentColor"
          strokeWidth="27"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    </svg>
  )
}
