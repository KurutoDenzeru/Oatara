/** Splits text on query terms and marks each hit like a highlighter stroke. */
export function Highlight({
  text,
  query,
  className,
}: {
  text: string
  query: string
  className?: string
}) {
  const terms = uniqueTerms(query)
  if (terms.length === 0) {
    return <span className={className}>{text}</span>
  }
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi")
  const parts = text.split(pattern)
  return (
    <span className={className}>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark
            key={index}
            className="rounded-[3px] bg-yellow-200/80 px-px text-inherit dark:bg-yellow-300/35"
          >
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        )
      )}
    </span>
  )
}

function uniqueTerms(query: string): string[] {
  const seen = new Set<string>()
  const terms: string[] = []
  for (const raw of query.trim().split(/\s+/)) {
    const term = raw.toLowerCase()
    if (term.length > 0 && !seen.has(term)) {
      seen.add(term)
      terms.push(term)
    }
  }
  return terms.toSorted((a, b) => b.length - a.length)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
