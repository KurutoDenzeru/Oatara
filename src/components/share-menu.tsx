import { useCallback, useState } from "react"
import { Check, ChevronDown, FileDown, Share2 } from "lucide-react"
import { useTranslation } from "react-i18next"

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
  const [copied, setCopied] = useState<"markdown" | "text" | "html" | null>(
    null
  )

  const copy = useCallback(
    async (mode: "markdown" | "text" | "html") => {
      const text =
        target.kind === "meeting"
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
      setTimeout(() => setCopied(null), 1800)
    },
    [target]
  )

  const exportPage = useCallback(async () => {
    const path =
      target.kind === "meeting"
        ? await api.exportMeetingHtml(target.id)
        : await api.exportNoteHtml(target.id)
    if (path) {
      setCopied("html")
      setTimeout(() => setCopied(null), 1800)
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
          <DropdownMenuItem onSelect={() => void copy("text")}>
            {t("share.copyNote")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy("html")}>
            {t("share.copyRich")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportPage()}>
            <FileDown className="size-3.5" strokeWidth={1.75} />
            {t("share.exportPage")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}

/**
 * Note header action. Opens the same menu a meeting uses, so a note gets rich
 * copy and the standalone page export instead of a silent plain-text copy.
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
