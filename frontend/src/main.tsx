import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import "./i18n"
import App from "@/App"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { api } from "@/lib/api"

function saveCrashReport(source: string, error: unknown) {
  try {
    const err = error instanceof Error ? error : null
    void api
      .saveCrashReport({
        source,
        message: err?.message ?? String(error),
        stack: err?.stack ?? "",
      })
      .catch(() => {})
  } catch {
    // Reporting must never mask the original error.
  }
}

function installCrashHandlers() {
  window.addEventListener("error", (event) =>
    saveCrashReport("window.onerror", event.error ?? event.message)
  )
  window.addEventListener("unhandledrejection", (event) =>
    saveCrashReport("unhandledrejection", event.reason)
  )
}

function boot() {
  installCrashHandlers()
  // The pill and panel windows take the transparent panel canvas from the
  // first frame. Their components set the same value on mount.
  const params = new URLSearchParams(window.location.search)
  document.documentElement.dataset.window =
    params.has("pill") || params.has("panel") ? "panel" : "main"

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
          <App />
          <Toaster
            position="bottom-right"
            offset={{
              bottom: "calc(var(--ask-dock-height, 0px) + 1.5rem)",
            }}
            mobileOffset={{
              bottom: "calc(var(--ask-dock-height, 0px) + 1.5rem)",
            }}
          />
        </TooltipProvider>
      </ThemeProvider>
    </StrictMode>
  )
}

boot()
