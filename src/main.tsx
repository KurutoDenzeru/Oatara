import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { Window } from "@wailsio/runtime"

import "./index.css"
import "./i18n"
import App from "@/App"
import { Panel } from "@/components/panel"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"

// One bundle serves both windows. The panel is a separate webview, so pick its
// tree from the window name instead of shipping a second HTML entry.
async function boot() {
  let isPanel = false
  try {
    const CurrentWindow = Window as unknown as new (
      name?: string
    ) => { Name(): Promise<string> }
    isPanel = (await new CurrentWindow().Name()) === "panel"
  } catch {
    // A plain browser has no window API; it is never the panel.
    isPanel = false
  }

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
}

void boot()
