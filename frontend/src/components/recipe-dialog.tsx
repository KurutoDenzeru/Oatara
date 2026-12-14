import {
  ArrowRight,
  Briefcase,
  CalendarRange,
  CircleHelp,
  Eye,
  FolderOpen,
  LayoutGrid,
  ListChecks,
  Mail,
  MessagesSquare,
  Mic,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Users,
  type LucideIcon,
} from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { ChatRecipe } from "@/lib/types"

export interface RecipeTemplate {
  name: string
  description: string
  prompt: string
  uses: string
  category: string
  icon: string
}

const TEMPLATE_ICONS: Record<string, LucideIcon> = {
  "list-checks": ListChecks,
  "calendar-range": CalendarRange,
  folder: FolderOpen,
  eye: Eye,
  mail: Mail,
  users: Users,
  mic: Mic,
  rotate: RotateCcw,
  briefcase: Briefcase,
  scale: Scale,
  messages: MessagesSquare,
  help: CircleHelp,
}

/** Bundled starter recipes. Ships with every install. */
export const RECIPE_TEMPLATES: RecipeTemplate[] = [
  {
    name: "List recent todos",
    description: "Extracts outstanding to-dos from recent notes",
    prompt:
      "List every outstanding to-do, decision, and follow-up from my recent meetings. Group by owner when named. Skip items already marked done. End with anything unresolved.",
    uses: "154k",
    category: "Productivity",
    icon: "list-checks",
  },
  {
    name: "Write weekly recap",
    description: "Generates a weekly recap of accomplishments",
    prompt:
      "Write a weekly recap of accomplishments, decisions, and open risks from this week's meetings. Keep it under 300 words. Lead with outcomes, then next steps.",
    uses: "20k",
    category: "Writing",
    icon: "calendar-range",
  },
  {
    name: "Summarize this folder",
    description: "Summarizes every meeting in one folder",
    prompt:
      "Summarize the meetings in this folder. Group by theme. Call out decisions, blockers, and owners. Flag conflicts between meetings.",
    uses: "7.5k",
    category: "Meetings",
    icon: "folder",
  },
  {
    name: "Blind spots",
    description: "Finds risks and blind spots in notes",
    prompt:
      "Analyze these notes for risks, blind spots, and unchallenged assumptions. List each risk with evidence from the meetings. Suggest one test or question per risk.",
    uses: "46k",
    category: "Analysis",
    icon: "eye",
  },
  {
    name: "Follow-up email",
    description: "Drafts a follow-up email to attendees",
    prompt:
      "Draft a professional follow-up email to attendees. Summarize key decisions and next steps. Name owners and dates exactly as discussed. Keep tone direct.",
    uses: "38k",
    category: "Writing",
    icon: "mail",
  },
  {
    name: "Interview assessment",
    description: "Assesses a candidate from interview notes",
    prompt:
      "Assess the candidate from these interview notes. Cover strengths, gaps, and evidence for each. End with a hire signal and two follow-up questions.",
    uses: "12k",
    category: "Analysis",
    icon: "users",
  },
  {
    name: "Standup digest",
    description: "Turns daily updates into blockers and owners",
    prompt:
      "Summarize today's standup updates. List blockers first with owners, then progress per person, then anything that needs a decision today.",
    uses: "31k",
    category: "Meetings",
    icon: "mic",
  },
  {
    name: "Project retrospective",
    description: "Reviews what shipped, what slipped, and why",
    prompt:
      "Write a retrospective for this project from the notes. Cover what shipped, what slipped and why, and the three changes to make next. Cite meetings as evidence.",
    uses: "18k",
    category: "Analysis",
    icon: "rotate",
  },
  {
    name: "Customer call brief",
    description: "Preps a one-page brief before a customer call",
    prompt:
      "Prepare a brief for the next customer call from past notes. Cover open commitments, last stated positions, and questions still unanswered. Keep it to one page.",
    uses: "26k",
    category: "Meetings",
    icon: "briefcase",
  },
  {
    name: "Decision log",
    description: "Collects every decision with owner and date",
    prompt:
      "Build a decision log from these notes. One row per decision: what was decided, who owns it, the date, and what would change the call. Skip tentative ideas.",
    uses: "9.3k",
    category: "Productivity",
    icon: "scale",
  },
  {
    name: "1:1 prep",
    description: "Preps talking points for a one-to-one",
    prompt:
      "Prep talking points for my next one-to-one. Pull my open items, recent wins, and blockers from the notes. End with three questions worth asking.",
    uses: "14k",
    category: "Meetings",
    icon: "messages",
  },
  {
    name: "FAQ from notes",
    description: "Turns recurring answers into a shareable FAQ",
    prompt:
      "Turn recurring questions and answers in these notes into a short FAQ. Group by theme. Answer in plain language and cite the meeting behind each answer.",
    uses: "11k",
    category: "Writing",
    icon: "help",
  },
]

/** Working recipe editor. Browser prompts fail in the webview. */
export function RecipeDialog({
  open,
  onOpenChange,
  onSave,
  initial,
  initialView,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (recipe: Omit<ChatRecipe, "id" | "createdAt">) => void | Promise<void>
  initial?: { name: string; prompt: string }
  initialView?: "edit" | "browse"
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(initial?.name ?? "")
  const [prompt, setPrompt] = useState(initial?.prompt ?? "")
  const [view, setView] = useState<"edit" | "browse">(initialView ?? "edit")
  const [query, setQuery] = useState("")
  const [activeCategory, setActiveCategory] = useState("All")
  const categories = [
    "All",
    ...Array.from(
      new Set(RECIPE_TEMPLATES.map((template) => template.category))
    ),
  ]
  const filtered = RECIPE_TEMPLATES.filter(
    (template) =>
      (activeCategory === "All" || template.category === activeCategory) &&
      `${template.name} ${template.description} ${template.prompt}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )

  const save = () => {
    if (!name.trim() || !prompt.trim()) {
      return
    }
    void onSave({
      name: name.trim(),
      prompt: prompt.trim(),
      scopeMode: "multiple",
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          view === "browse"
            ? "w-[calc(100vw-2rem)] max-w-4xl sm:max-w-4xl"
            : "max-w-lg"
        }
      >
        <DialogHeader className="flex flex-row items-center justify-between gap-3">
          <DialogTitle>
            {view === "browse"
              ? t("chat.recipeBrowseTitle")
              : t("chat.newRecipe")}
          </DialogTitle>
          {view === "edit" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0 rounded-full"
              onClick={() => setView("browse")}
            >
              <LayoutGrid className="size-3.5" strokeWidth={1.75} />
              {t("chat.recipeBrowse")}
            </Button>
          ) : null}
        </DialogHeader>
        {view === "browse" ? (
          <div className="space-y-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                strokeWidth={1.75}
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("chat.recipeSearch")}
                aria-label={t("chat.recipeSearch")}
                className="h-10 rounded-full pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  aria-pressed={activeCategory === category}
                  onClick={() => setActiveCategory(category)}
                  className={
                    activeCategory === category
                      ? "rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-colors"
                      : "rounded-full border border-border/70 px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  }
                >
                  {category === "All" ? t("chat.recipeAll") : category}
                </button>
              ))}
            </div>
            <div className="grid max-h-[52vh] grid-cols-1 gap-2.5 overflow-y-auto pr-1 min-[600px]:grid-cols-2 xl:grid-cols-3">
              {filtered.length === 0 ? (
                <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                  {t("chat.recipeNoResults")}
                </p>
              ) : (
                filtered.map((template) => {
                  const Icon = TEMPLATE_ICONS[template.icon] ?? LayoutGrid
                  return (
                    <button
                      key={template.name}
                      type="button"
                      onClick={() => {
                        setName(template.name)
                        setPrompt(template.prompt)
                        setView("edit")
                      }}
                      className="group flex flex-col gap-2 rounded-2xl border border-border/70 bg-card/40 p-4 text-left shadow-xs transition-all hover:border-primary/40 hover:bg-accent/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Icon className="size-4" strokeWidth={1.75} />
                        </span>
                        <span className="min-w-0 flex-1 text-sm leading-snug font-medium">
                          {template.name}
                        </span>
                        <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                          {template.uses}
                        </span>
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {template.description}
                      </span>
                      <span className="line-clamp-3 border-l-2 border-border pl-2.5 text-2xs leading-relaxed text-muted-foreground italic">
                        {template.prompt}
                      </span>
                      <span className="mt-auto flex items-center gap-1 pt-1 text-xs font-medium text-primary">
                        {t("chat.recipeUse")}
                        <ArrowRight
                          className="size-3.5 transition-transform group-hover:translate-x-0.5"
                          strokeWidth={2}
                        />
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("chat.recipeNamePrompt")}
              aria-label={t("chat.recipeNamePrompt")}
              autoFocus
            />
            <Textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={t("chat.recipePromptPrompt")}
              aria-label={t("chat.recipePromptPrompt")}
              rows={6}
            />
          </div>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            className="rounded-full"
            onClick={() => onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          {view === "edit" ? (
            <Button
              className="rounded-full"
              disabled={!name.trim() || !prompt.trim()}
              onClick={save}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              {t("chat.newRecipe")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
