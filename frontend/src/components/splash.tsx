import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { OataraMark } from "@/components/oatara-mark"

// StrictMode mounts twice in development, so the intro plays once per launch.
let played = false

const WORD = "Oatara"

/** The first frame: paper, the mark, the name. No gradient, no spinner. */
export function Splash({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation()
  const [leaving, setLeaving] = useState(false)
  const finished = useRef(false)
  // The parent re-renders as startup queries resolve and passes a new arrow,
  // so the callback is read at fire time. A dependency would restart the hold.
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })

  useEffect(() => {
    const reduced =
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "reduce"
    const finish = () => {
      if (finished.current) {
        return
      }
      finished.current = true
      setLeaving(true)
      window.setTimeout(() => done.current(), reduced ? 0 : 240)
    }
    // Any click or key cuts the intro short, so it never delays a user.
    const hold = window.setTimeout(finish, reduced ? 420 : 1250)
    window.addEventListener("pointerdown", finish)
    window.addEventListener("keydown", finish)
    return () => {
      window.clearTimeout(hold)
      window.removeEventListener("pointerdown", finish)
      window.removeEventListener("keydown", finish)
    }
  }, [])

  return (
    <div className={leaving ? "splash splash-leave" : "splash"} aria-hidden>
      <div className="splash-grain" />
      <div className="splash-stage">
        <OataraMark className="splash-mark" />
        <div className="splash-word">
          {WORD.split("").map((letter, index) => (
            <span
              key={`${letter}${index}`}
              className="splash-letter"
              style={{ animationDelay: `${400 + index * 28}ms` }}
            >
              {letter}
            </span>
          ))}
        </div>
        <div className="splash-rule" />
        <p className="splash-caption">{t("splash.tagline")}</p>
      </div>
    </div>
  )
}

export function splashPlayed() {
  return played
}

export function markSplashPlayed() {
  played = true
}
