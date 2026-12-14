import type { ReactNode } from "react"

/** Words that fade in as they mount, for text that arrives live. */
export function StreamedWords({ text }: { text: string }): ReactNode {
  return (
    <>
      {text.split(" ").map((word, index) => (
        <span
          key={index}
          className="animate-stream"
          style={{ animationDelay: `${Math.min(index * 8, 240)}ms` }}
        >
          {word}{" "}
        </span>
      ))}
    </>
  )
}

/** Paragraph text with a word-by-word fade for freshly written summaries. */
export function StreamedText({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {text.split(/\n\n+/).map((paragraph, pIndex) => (
        <p key={pIndex}>
          <StreamedWords text={paragraph} />
        </p>
      ))}
    </div>
  )
}
