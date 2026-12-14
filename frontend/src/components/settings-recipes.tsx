import { Pencil, Plus, Star, Trash2 } from "lucide-react"
import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Group } from "@/components/settings-group"
import { RecipeDialog } from "@/components/recipe-dialog"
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
import { useQuery } from "@/hooks/use-query"
import { api } from "@/lib/api"
import { favoriteFirst } from "@/lib/suggest-recipe"
import type { Recipe, Settings } from "@/lib/types"

const RECIPE_EMOJIS = [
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
export function SettingsRecipesTab({
  draft,
  onDraft,
  onPersist,
  onSave,
  onError,
  recipes,
  onRecipes,
}: {
  draft: Settings
  onDraft: (next: Settings) => void
  onPersist: (next: Settings) => Promise<void>
  onSave: (next: Settings) => Promise<unknown>
  onError: (message: string) => void
  recipes: Recipe[]
  onRecipes: (all: Recipe[]) => void
}) {
  const { t } = useTranslation()
  const [recipeOpen, setRecipeOpen] = useState(false)
  const [recipeDraft, setRecipeDraft] = useState<Recipe>({
    id: "",
    name: "",
    instructions: "",
    builtin: false,
  })
  const [recipeBusy, setRecipeBusy] = useState(false)
  const [chatRecipeOpen, setChatRecipeOpen] = useState(false)
  const [chatRecipeView, setChatRecipeView] = useState<"edit" | "browse">(
    "edit"
  )
  const chatRecipesQuery = useQuery(api.listChatRecipes, [])
  const builtinRecipes = recipes.filter((entry) => entry.builtin)

  const saveRecipe = useCallback(async () => {
    onError("")
    setRecipeBusy(true)
    try {
      const all = await api.saveRecipe(recipeDraft)
      const custom = all.filter((entry) => !entry.builtin)
      const next = { ...draft, recipes: custom }
      onDraft(next)
      await onPersist(next)
      setRecipeOpen(false)
    } catch (failure) {
      onError(String(failure))
      toast.error(t("settings.saveFailed"), {
        description: String(failure),
      })
    } finally {
      setRecipeBusy(false)
    }
  }, [draft, onDraft, onPersist, onError, recipeDraft, t])

  const removeRecipe = useCallback(
    async (id: string) => {
      onError("")
      try {
        const all = await api.deleteRecipe(id)
        const custom = all.filter((entry) => !entry.builtin)
        const next = { ...draft, recipes: custom }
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

  const openNewRecipe = useCallback(() => {
    setRecipeDraft({
      id: "",
      name: "",
      instructions: "",
      builtin: false,
    })
    setRecipeOpen(true)
  }, [])

  return (
    <>
      <div className="flex w-full flex-col gap-4">
        <Group
          title={t("settings.recipes")}
          description={t("settings.recipesHint")}
          action={
            <Button size="sm" variant="outline" onClick={openNewRecipe}>
              <Plus className="size-3.5" strokeWidth={1.75} />
              {t("settings.recipeAdd")}
            </Button>
          }
        >
          <div className="mb-5">
            <Field>
              <FieldLabel htmlFor="default-template">
                {t("settings.defaultTemplate")}
              </FieldLabel>
              <Select
                value={draft.defaultRecipe || "standard"}
                onValueChange={(value) =>
                  onDraft({ ...draft, defaultRecipe: value })
                }
              >
                <SelectTrigger
                  id="default-template"
                  className="w-full max-w-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {favoriteFirst(recipes).map((recipe) => (
                    <SelectItem key={recipe.id} value={recipe.id}>
                      {recipe.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                {t("settings.defaultTemplateHint")}
              </FieldDescription>
            </Field>
          </div>
          {draft.recipes.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("settings.recipeEmpty")}
            </p>
          ) : (
            <ScrollArea className="max-h-[560px] w-full pr-3 [&_[data-slot=scroll-area-viewport]]:max-h-[560px]">
              <ul className="divide-y divide-border/60">
                {draft.recipes.map((recipe) => (
                  <li
                    key={recipe.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-medium">{recipe.name}</p>
                      <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
                        {recipe.instructions}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("settings.recipeFavorite")}
                        onClick={async () => {
                          const favs = draft.favoriteRecipes ?? []
                          const next = !favs.includes(recipe.id)
                          const all = await api.setRecipeFavorite(
                            recipe.id,
                            next
                          )
                          onRecipes(all)
                          onDraft({
                            ...draft,
                            favoriteRecipes: next
                              ? [...favs, recipe.id]
                              : favs.filter((id) => id !== recipe.id),
                          })
                        }}
                      >
                        <Star
                          className={
                            (draft.favoriteRecipes ?? []).includes(recipe.id)
                              ? "size-3.5 fill-current"
                              : "size-3.5"
                          }
                          strokeWidth={1.75}
                        />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("settings.recipeEdit")}
                        onClick={() => {
                          setRecipeDraft(recipe)
                          setRecipeOpen(true)
                        }}
                      >
                        <Pencil className="size-3.5" strokeWidth={1.75} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("settings.recipeDelete")}
                        onClick={() => void removeRecipe(recipe.id)}
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}

          {builtinRecipes.length > 0 ? (
            <div className="mt-5 border-t border-border/60 pt-4">
              <p className="text-xs font-medium">
                {t("settings.recipesExamples")}
              </p>
              <ScrollArea className="max-h-[560px] w-full pr-3 [&_[data-slot=scroll-area-viewport]]:max-h-[560px]">
                <ul className="mt-2 divide-y divide-border/60">
                  {builtinRecipes.map((recipe) => (
                    <li
                      key={recipe.id}
                      className="flex flex-wrap items-start justify-between gap-3 py-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium">{recipe.name}</p>
                        <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
                          {recipe.instructions}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("settings.recipeFavorite")}
                          onClick={async () => {
                            const favs = draft.favoriteRecipes ?? []
                            const next = !favs.includes(recipe.id)
                            const all = await api.setRecipeFavorite(
                              recipe.id,
                              next
                            )
                            onRecipes(all)
                            onDraft({
                              ...draft,
                              favoriteRecipes: next
                                ? [...favs, recipe.id]
                                : favs.filter((id) => id !== recipe.id),
                            })
                          }}
                        >
                          <Star
                            className={
                              (draft.favoriteRecipes ?? []).includes(recipe.id)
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
                            setRecipeDraft({
                              id: recipe.id,
                              name: recipe.name,
                              instructions: recipe.instructions,
                              builtin: false,
                            })
                            setRecipeOpen(true)
                          }}
                        >
                          {t("settings.recipeEdit")}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </div>
          ) : null}
        </Group>
        <Group
          title={t("settings.chatRecipes")}
          description={t("settings.chatRecipesHint")}
          action={
            <span className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setChatRecipeView("browse")
                  setChatRecipeOpen(true)
                }}
              >
                {t("chat.recipeBrowse")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setChatRecipeView("edit")
                  setChatRecipeOpen(true)
                }}
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
                {t("settings.recipeAdd")}
              </Button>
            </span>
          }
        >
          {(chatRecipesQuery.data ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("settings.chatRecipeEmpty")}
            </p>
          ) : (
            <ScrollArea className="max-h-[560px] w-full pr-3 [&_[data-slot=scroll-area-viewport]]:max-h-[560px]">
              <ul className="divide-y divide-border/60">
                {(chatRecipesQuery.data ?? []).map((recipe) => (
                  <li key={recipe.id} className="flex items-start gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {recipe.name}
                      </p>
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        {recipe.prompt}
                      </p>
                    </div>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("settings.recipeDelete")}
                      onClick={() =>
                        void api
                          .deleteChatRecipe(recipe.id)
                          .then(() => chatRecipesQuery.reload())
                          .catch(() => {})
                      }
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}
        </Group>
        <RecipeDialog
          key={`${chatRecipeOpen}-${chatRecipeView}`}
          open={chatRecipeOpen}
          onOpenChange={setChatRecipeOpen}
          initialView={chatRecipeView}
          onSave={(recipe) =>
            api
              .saveChatRecipe({ id: "", createdAt: "", ...recipe })
              .then((all) => chatRecipesQuery.setData(all))
              .catch(() => {})
          }
        />
      </div>
      <Dialog open={recipeOpen} onOpenChange={setRecipeOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {recipeDraft.id
                ? t("settings.recipeEdit")
                : t("settings.recipeAdd")}
            </DialogTitle>
            <DialogDescription>
              {t("settings.recipeDialogHint")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Field>
              <FieldLabel htmlFor="recipe-name">
                {t("settings.recipeName")}
              </FieldLabel>
              <Input
                id="recipe-name"
                value={recipeDraft.name}
                placeholder={t("settings.recipeNamePlaceholder")}
                onChange={(event) =>
                  setRecipeDraft({
                    ...recipeDraft,
                    name: event.target.value,
                  })
                }
              />
            </Field>
            <div className="flex flex-wrap gap-1">
              {RECIPE_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  className="rounded-md px-1.5 py-1 text-base hover:bg-accent"
                  onClick={() =>
                    setRecipeDraft({
                      ...recipeDraft,
                      name: recipeDraft.name.trim()
                        ? `${emoji} ${recipeDraft.name.trim()}`
                        : emoji,
                    })
                  }
                >
                  {emoji}
                </button>
              ))}
            </div>
            <Field>
              <FieldLabel htmlFor="recipe-instructions">
                {t("settings.recipeInstructions")}
              </FieldLabel>
              <Textarea
                id="recipe-instructions"
                value={recipeDraft.instructions}
                rows={4}
                placeholder={t("settings.recipeInstructionsPlaceholder")}
                onChange={(event) =>
                  setRecipeDraft({
                    ...recipeDraft,
                    instructions: event.target.value,
                  })
                }
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecipeOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={
                recipeBusy ||
                recipeDraft.name.trim().length === 0 ||
                recipeDraft.instructions.trim().length === 0
              }
              onClick={() => void saveRecipe()}
            >
              {t("settings.recipeSave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
