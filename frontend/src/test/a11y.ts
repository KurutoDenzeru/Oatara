import axe from "axe-core"
import { expect } from "vitest"

/**
 * Run axe on rendered UI. Color contrast needs a real layout engine, so tests
 * disable that rule and contrast is covered by token-level checks instead.
 */
export async function expectNoA11yViolations(
  container: Element = document.body
) {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
  })
  const summary = results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.help} (${violation.nodes
        .map((node) => node.html)
        .slice(0, 3)
        .join(" | ")})`
  )
  expect(summary).toEqual([])
}
