import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import "./i18n"
import App from "@/App"
import { Panel } from "@/components/panel"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"

// One bundle serves both windows. The panel window loads with ?window=panel
// and picks its tree from the query, so detection never depends on a runtime
// call racing webview startup.
function boot() {
  const isPanel =
    new URLSearchParams(window.location.search).get("window") === "panel"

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
        <TooltipProvider delayDuration={150}>
          {isPanel ? <Panel /> : <App />}
          {isPanel ? null : <Toaster position="bottom-right" />}
        </TooltipProvider>
      </ThemeProvider>
    </StrictMode>
  )
}

boot()
