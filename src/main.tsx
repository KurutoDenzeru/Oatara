import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { getCurrentWindow } from "@tauri-apps/api/window"

import "./index.css"
import "./i18n"
import App from "@/App"
import { Panel } from "@/components/panel"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"

// One bundle serves both windows. The panel is a separate webview, so pick its
// tree from the window label instead of shipping a second HTML entry.
const isPanel = (() => {
  try {
    return getCurrentWindow().label === "panel"
  } catch {
    // A plain browser has no window API; it is never the panel.
    return false
  }
})()

// The two windows need different chrome: the main window paints a surface, the
// panel must stay transparent so its rounded corners show through.
document.documentElement.dataset.window = isPanel ? "panel" : "main"

// ThemeProvider applies the class in an effect, which is one paint too late:
// the splash and the first frame would use the wrong tokens. Resolve the same
// value here, before React mounts.
const storedTheme = window.localStorage.getItem("theme")
document.documentElement.classList.add(
  storedTheme === "light" || storedTheme === "dark"
    ? storedTheme
    : window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light"
)

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        {isPanel ? <Panel /> : <App />}
        {isPanel ? null : <Toaster position="bottom-right" />}
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>
)
