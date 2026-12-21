import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import type { ChatGPTStatus } from "@/lib/types"

/** ChatGPT account controls for the ChatGPT provider card. */
export function ChatGPTAccount() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<ChatGPTStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (typeof api.chatGPTStatus !== "function") {
      // oxlint-disable-next-line react/set-state-in-effect -- initial status comes from the backend, not user input
      setStatus({ signedIn: false, accountId: "" })
      return
    }
    api.chatGPTStatus().then(
      (next) => setStatus(next ?? { signedIn: false, accountId: "" }),
      () => setStatus({ signedIn: false, accountId: "" })
    )
  }, [])

  const signIn = async () => {
    setBusy(true)
    try {
      const next = await api.chatGPTSignIn()
      setStatus(next)
      toast.success(
        t("settings.chatgptSignedIn", { defaultValue: "Signed in to ChatGPT" })
      )
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    setBusy(true)
    try {
      await api.chatGPTSignOut()
      setStatus({ signedIn: false, accountId: "" })
    } catch (failure) {
      toast.error(String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2">
      <div className="min-w-0 text-xs">
        <p className="font-medium">
          {status?.signedIn
            ? t("settings.chatgptSignedIn", {
                defaultValue: "Signed in to ChatGPT",
              })
            : t("settings.chatgptNotSignedIn", {
                defaultValue: "Sign in to use ChatGPT",
              })}
        </p>
        {status?.signedIn && status.accountId ? (
          <p className="truncate text-muted-foreground">{status.accountId}</p>
        ) : null}
      </div>
      {status?.signedIn ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void signOut()}
        >
          {t("settings.chatgptSignOut", { defaultValue: "Sign out" })}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy || status === null}
          onClick={() => void signIn()}
        >
          {busy
            ? t("settings.chatgptWaiting", {
                defaultValue: "Waiting for browser",
              })
            : t("settings.chatgptSignIn", {
                defaultValue: "Sign in with ChatGPT",
              })}
        </Button>
      )}
    </div>
  )
}
