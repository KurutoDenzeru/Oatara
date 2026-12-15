import { Pencil, Plus, Star, Trash2 } from "lucide-react"
import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Group } from "@/components/settings-group"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"
import { favoriteFirst } from "@/lib/suggest-template"
import type { Template, Settings } from "@/lib/types"

const TEMPLATE_EMOJIS = [
  "📝",
  "💼",
  "👥",
  "🎯",
  "💡",
  "📊",
  "🔍",
  "🏃",
  "💰",
  "🚀",
  "🎓",
  "⚖️",
  "✅",
  "✉️",
  "☕",
  "🎨",
  "🏦",
  "🧪",
  "🔄",
  "🏛️",
  "🎙️",
  "📅",
  "🔁",
  "🧑‍💼",
] as const
export function SettingsTemplatesTab({
  draft,
  onDraft,
  onPersist,
  onSave,
  onError,
  templates,
  onTemplates,
}: {
  draft: Settings
  onDraft: (next: Settings) => void
  onPersist: (next: Settings) => Promise<void>
  onSave: (next: Settings) => Promise<unknown>
  onError: (message: string) => void
  templates: Template[]
  onTemplates: (all: Template[]) => void
}) {
  const { t } = useTranslation()
  const [templateOpen, setTemplateOpen] = useState(false)
  const [templateDraft, setTemplateDraft] = useState<Template>({
    id: "",
    name: "",
    instructions: "",
    builtin: false,
  })
  const [templateBusy, setTemplateBusy] = useState(false)
  const builtinTemplates = templates.filter((entry) => entry.builtin)

  const saveTemplate = useCallback(async () => {
    onError("")
    setTemplateBusy(true)
    try {
      const all = await api.saveTemplate(templateDraft)
      const custom = all.filter((entry) => !entry.builtin)
      const next = { ...draft, templates: custom }
      onDraft(next)
      await onPersist(next)
      setTemplateOpen(false)
    } catch (failure) {
      onError(String(failure))
      toast.error(t("settings.saveFailed"), {
        description: String(failure),
      })
    } finally {
      setTemplateBusy(false)
    }
  }, [draft, onDraft, onPersist, onError, templateDraft, t])

  const removeTemplate = useCallback(
    async (id: string) => {
      onError("")
      try {
        const all = await api.deleteTemplate(id)
        const custom = all.filter((entry) => !entry.builtin)
        const next = { ...draft, templates: custom }
        onDraft(next)
        await onSave(next)
        toast.success(t("settings.saved"))
      } catch (failure) {
        onError(String(failure))
        toast.error(t("settings.saveFailed"), {
          description: String(failure),
        })
      }
    },
    [draft, onDraft, onSave, onError, t]
  )

  const openNewTemplate = useCallback(() => {
    setTemplateDraft({
      id: "",
      name: "",
      instructions: "",
      builtin: false,
    })
    setTemplateOpen(true)
  }, [])

  return (
    <>
      <div className="flex w-full flex-col gap-4">
        <Group
          title={t("settings.templates")}
          description={t("settings.templatesHint")}
          action={
            <Button size="sm" variant="outline" onClick={openNewTemplate}>
              <Plus className="size-3.5" strokeWidth={1.75} />
              {t("settings.templateAdd")}
            </Button>
          }
        >
          <div className="mb-5">
            <Field>
              <FieldLabel htmlFor="default-template">
                {t("settings.defaultTemplate")}
              </FieldLabel>
              <Select
                value={draft.defaultTemplate || "standard"}
                onValueChange={(value) =>
                  onDraft({ ...draft, defaultTemplate: value })
                }
              >
                <SelectTrigger
                  id="default-template"
                  className="w-full max-w-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {favoriteFirst(templates).map((template) => (
                    <SelectItem key={template.id} value={template.id}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                {t("settings.defaultTemplateHint")}
              </FieldDescription>
            </Field>
          </div>
          {draft.templates.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("settings.templateEmpty")}
            </p>
          ) : (
            <ScrollArea className="max-h-[560px] w-full pr-3 [&_[data-slot=scroll-area-viewport]]:max-h-[560px]">
              <ul className="divide-y divide-border/60">
                {draft.templates.map((template) => (
                  <li
                    key={template.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-medium">{template.name}</p>
                      <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
                        {template.instructions}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("settings.templateFavorite")}
                        onClick={async () => {
                          const favs = draft.favoriteTemplates ?? []
                          const next = !favs.includes(template.id)
                          const all = await api.setTemplateFavorite(
                            template.id,
                            next
                          )
                          onTemplates(all)
                          onDraft({
                            ...draft,
                            favoriteTemplates: next
                              ? [...favs, template.id]
                              : favs.filter((id) => id !== template.id),
                          })
                        }}
                      >
                        <Star
                          className={
                            (draft.favoriteTemplates ?? []).includes(
                              template.id
                            )
                              ? "size-3.5 fill-current"
                              : "size-3.5"
                          }
                          strokeWidth={1.75}
                        />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("settings.templateEdit")}
                        onClick={() => {
                          setTemplateDraft(template)
                          setTemplateOpen(true)
                        }}
                      >
                        <Pencil className="size-3.5" strokeWidth={1.75} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("settings.templateDelete")}
                        onClick={() => void removeTemplate(template.id)}
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}

          {builtinTemplates.length > 0 ? (
            <div className="mt-5 border-t border-border/60 pt-4">
              <p className="text-xs font-medium">
                {t("settings.templatesExamples")}
              </p>
              <ScrollArea className="max-h-[560px] w-full pr-3 [&_[data-slot=scroll-area-viewport]]:max-h-[560px]">
                <ul className="mt-2 divide-y divide-border/60">
                  {builtinTemplates.map((template) => (
                    <li
                      key={template.id}
                      className="flex flex-wrap items-start justify-between gap-3 py-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium">{template.name}</p>
                        <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
                          {template.instructions}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("settings.templateFavorite")}
                          onClick={async () => {
                            const favs = draft.favoriteTemplates ?? []
                            const next = !favs.includes(template.id)
                            const all = await api.setTemplateFavorite(
                              template.id,
                              next
                            )
                            onTemplates(all)
                            onDraft({
                              ...draft,
                              favoriteTemplates: next
                                ? [...favs, template.id]
                                : favs.filter((id) => id !== template.id),
                            })
                          }}
                        >
                          <Star
                            className={
                              (draft.favoriteTemplates ?? []).includes(
                                template.id
                              )
                                ? "size-3.5 fill-current"
                                : "size-3.5"
                            }
                            strokeWidth={1.75}
                          />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="shrink-0"
                          onClick={() => {
                            setTemplateDraft({
                              id: template.id,
                              name: template.name,
                              instructions: template.instructions,
                              builtin: false,
                            })
                            setTemplateOpen(true)
                          }}
                        >
                          {t("settings.templateEdit")}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </div>
          ) : null}
        </Group>
      </div>
      <Dialog open={templateOpen} onOpenChange={setTemplateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {templateDraft.id
                ? t("settings.templateEdit")
                : t("settings.templateAdd")}
            </DialogTitle>
            <DialogDescription>
              {t("settings.templateDialogHint")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Field>
              <FieldLabel htmlFor="template-name">
                {t("settings.templateName")}
              </FieldLabel>
              <Input
                id="template-name"
                value={templateDraft.name}
                placeholder={t("settings.templateNamePlaceholder")}
                onChange={(event) =>
                  setTemplateDraft({
                    ...templateDraft,
                    name: event.target.value,
                  })
                }
              />
            </Field>
            <div className="flex flex-wrap gap-1">
              {TEMPLATE_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  className="rounded-md px-1.5 py-1 text-base hover:bg-accent"
                  onClick={() =>
                    setTemplateDraft({
                      ...templateDraft,
                      name: templateDraft.name.trim()
                        ? `${emoji} ${templateDraft.name.trim()}`
                        : emoji,
                    })
                  }
                >
                  {emoji}
                </button>
              ))}
            </div>
            <Field>
              <FieldLabel htmlFor="template-instructions">
                {t("settings.templateInstructions")}
              </FieldLabel>
              <Textarea
                id="template-instructions"
                value={templateDraft.instructions}
                rows={4}
                placeholder={t("settings.templateInstructionsPlaceholder")}
                onChange={(event) =>
                  setTemplateDraft({
                    ...templateDraft,
                    instructions: event.target.value,
                  })
                }
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={
                templateBusy ||
                templateDraft.name.trim().length === 0 ||
                templateDraft.instructions.trim().length === 0
              }
              onClick={() => void saveTemplate()}
            >
              {t("settings.templateSave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
