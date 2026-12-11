import { useTranslation } from "react-i18next"
import { MuesliMark } from "@/components/muesli-mark"

/** Shown when the UI runs in a plain browser, where no Tauri commands exist. */
export function DesktopRequired() {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-8 text-foreground">
      <div className="w-full max-w-md space-y-4 text-center">
        <MuesliMark className="mx-auto size-12" />
        <div className="space-y-2">
          <h1 className="text-lg font-semibold">{t("browser.title")}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("browser.body")}
          </p>
        </div>
        <pre className="rounded-lg border border-border bg-muted px-3 py-2 text-left font-mono text-xs">
          bun tauri dev
        </pre>
      </div>
    </div>
  )
}
