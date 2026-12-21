import { useCallback, useEffect, useRef, useState } from "react"
import { Check, ChevronDown, Share2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { api } from "@/lib/api"
import { noteHtml } from "@/lib/markdown"
import type { Note } from "@/lib/types"

type Target = { kind: "meeting"; id: string } | { kind: "note"; id: string }

/**
 * Copy a meeting or note as Markdown. A file share link needs a remote server,
 * so this copies clean Markdown to the clipboard, ready for mail, Slack, or a doc.
 */
export function ShareMenu({
  target,
  label,
  className,
}: {
  target: Target
  label?: string
  className?: string
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<
    "markdown" | "text" | "html" | "enhanced" | "transcript" | null
  >(null)
  const resetTimer = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (resetTimer.current !== undefined) {
        window.clearTimeout(resetTimer.current)
      }
    },
    []
  )

  const copy = useCallback(
    async (mode: "markdown" | "text" | "html" | "enhanced" | "transcript") => {
      const text =
        mode === "enhanced" && target.kind === "meeting"
          ? await api.meetingEnhancedNotes(target.id)
          : mode === "transcript" && target.kind === "meeting"
            ? await api.meetingTranscript(target.id)
            : target.kind === "meeting"
              ? await api.meetingMarkdown(target.id)
              : await api.noteMarkdown(target.id)
      if (mode === "html") {
        // Rich text so the paste lands formatted in mail and docs.
        const html = noteHtml(
          target.kind === "meeting" ? "Meeting" : "Note",
          text
        )
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([text], { type: "text/plain" }),
          }),
        ])
      } else {
        await navigator.clipboard.writeText(text)
      }
      setCopied(mode)
      if (resetTimer.current !== undefined) {
        window.clearTimeout(resetTimer.current)
      }
      resetTimer.current = window.setTimeout(() => setCopied(null), 1800)
    },
    [target]
  )

  const exportPDF = useCallback(async () => {
    try {
      const saved =
        target.kind === "meeting"
          ? await api.exportMeetingPDF(target.id)
          : await api.exportNotePDF(target.id)
      if (saved) {
        toast.success("PDF saved", { description: saved })
      }
    } catch (failure) {
      toast.error(String(failure))
    }
  }, [target])

  return (
    <ButtonGroup className={className}>
      <Button
        variant="outline"
        size="sm"
        aria-label={t("share.quick")}
        onClick={() => void copy("markdown")}
      >
        {copied ? (
          <Check className="size-3.5 text-success" strokeWidth={2} />
        ) : (
          <Share2 className="size-3.5" strokeWidth={1.75} />
        )}
        {label ?? t("share.action")}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm" aria-label={t("share.more")}>
            <ChevronDown className="size-3.5" strokeWidth={2} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem onSelect={() => void copy("markdown")}>
            {t("share.copyMarkdown")}
          </DropdownMenuItem>
          {target.kind === "meeting" ? (
            <>
              <DropdownMenuItem onSelect={() => void copy("enhanced")}>
                {t("share.copyEnhanced")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copy("transcript")}>
                {t("share.copyTranscript")}
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuItem onSelect={() => void copy("text")}>
            {t("share.copyNote")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy("html")}>
            {t("share.copyRich")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportPDF()}>
            Export PDF
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}

/**
 * Note header action. Opens the same menu a meeting uses.
 */
export function CopyNoteButton({ note }: { note: Note }) {
  const { t } = useTranslation()
  return (
    <ShareMenu
      target={{ kind: "note", id: note.id }}
      label={t("share.action")}
    />
  )
}
