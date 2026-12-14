import { CheckCircle2, Wrench } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { OataraMark } from "@/components/oatara-mark"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"

/** One provider tool step behind a chat answer. */
export interface ThinkingStep {
  id: string
  title: string
  status: "running" | "done" | "error"
}

/**
 * Collapsed-by-default accordion over the provider trace. While busy
 * the trigger names the running step; after the answer it reads as
 * the time the trace took. No steps means no render at all.
 */
export function ThinkingBlock({
  steps,
  pending,
  startedAt,
}: {
  steps: ThinkingStep[]
  pending: boolean
  startedAt: number | null
}) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!pending) {
      return
    }
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [pending])

  if (steps.length === 0 && !pending) {
    return null
  }
  const running = steps.find((step) => step.status === "running")
  const seconds = startedAt
    ? Math.max(0, Math.round((now - startedAt) / 1000))
    : 0
  const label = pending
    ? (running?.title ?? t("chat.thinking"))
    : t("chat.thoughtFor", { seconds })
  if (steps.length === 0) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <OataraMark className="thinking-mark size-4 text-primary" />
        <span className="shimmer">{label}</span>
      </div>
    )
  }
  return (
    <Accordion type="single" collapsible className="w-full">
      <AccordionItem value="thinking" className="border-b-0">
        <AccordionTrigger className="justify-start gap-1 py-1 text-sm font-normal text-muted-foreground hover:no-underline [&>svg]:size-4">
          {pending ? (
            <OataraMark className="thinking-mark size-4 shrink-0 text-primary" />
          ) : null}
          <span className={pending && running ? "shimmer" : undefined}>
            {label}
          </span>
        </AccordionTrigger>
        <AccordionContent>
          <div className="space-y-1 border-l border-border/60 pl-3">
            {steps.map((step) => (
              <p
                key={step.id}
                className="flex items-center gap-2 text-sm text-muted-foreground"
              >
                {step.status === "done" ? (
                  <CheckCircle2
                    className="size-4 shrink-0"
                    strokeWidth={1.75}
                  />
                ) : (
                  <Wrench className="size-4 shrink-0" strokeWidth={1.75} />
                )}
                <span className="truncate">{step.title}</span>
              </p>
            ))}
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
