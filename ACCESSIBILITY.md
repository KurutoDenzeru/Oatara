# Accessibility

Accessibility matters to Oatara because people use the app to record meetings, read transcripts, search notes, and write summaries. Everyone, including people with disabilities and people who use assistive technology, must be able to use Oatara and contribute to it.

This document explains our accessibility priorities, the expectations for contributors, and how to report an accessibility barrier.

## Priorities

- **Accessibility target:** We work toward [WCAG 2.2 Level AA](https://www.w3.org/TR/WCAG22). This target guides our work but is not a claim of verified conformance.
- **Keyboard support:** Interactive controls should work with a keyboard alone, with a visible focus indicator and a logical tab order. Oatara includes keyboard shortcuts for navigation, recording, lists, search, and audio playback. Selection actions open one popover at a time, and focus does not move the page.
- **Screen reader support:** Controls use semantic HTML and accessible labels. Icon-only buttons carry names, dialogs and menus use accessible primitives, and status and error messages use live regions where needed.
- **Readable content:** Oatara provides settings for theme, accent color, four text sizes, a dyslexia-friendly font, high contrast, and reduced motion. The app also respects the system reduced-motion preference.
- **Language support:** The interface is available in 22 languages. Arabic, Persian, Hebrew, and Urdu use right-to-left layout. The document language and direction are set so assistive technology can pronounce and navigate them correctly.

## Contributor expectations

If you contribute code or content, please follow these guardrails so we do not regress accessibility:

- **Testing**
  - Do at least one keyboard-only pass on any change that involves interactive UI elements.
    - Tab order is logical, with no jumps or traps, and reaches all interactive controls.
    - A visible focus indicator is always present and has sufficient contrast.
    - All actions work by keyboard, including Tab, Shift+Tab, Enter, Space, and arrow keys where expected.
    - You can move into and out of dialogs, menus, popovers, and editors without a keyboard trap.
  - Test with an automated accessibility tool when possible, such as [axe DevTools](https://www.deque.com/axe/devtools/). `bun run lint` enables the `jsx-a11y` rules, and `bun run test` runs axe checks on rendered screens.
  - Spot-check screen reader behavior for new components and significant content changes.
  - Test selection actions in notes and meeting summaries. Only one popover opens, focus enters it without scrolling the page, and Escape or Cancel closes it.
  - Check changes against the accessibility settings in **Settings > Appearance**: high contrast, larger text, the dyslexia-friendly font, and reduced motion. Check right-to-left layout when you change layout code.
- **Implementation**
  - Use semantic HTML and the existing accessible UI primitives in `frontend/src/components/ui/`.
  - Give icon-only buttons an accessible name with `aria-label` and a visible tooltip.
  - Preserve visible focus styles. Do not remove focus indicators without an accessible replacement.
  - Use `role="status"`, `role="alert"`, or `aria-live` for dynamic status and error messages.
  - Do not use color alone to convey state or meaning.
  - Open one selection popover at a time. Focus a fixed popover with `preventScroll` so the page does not jump.
  - Drive transcript playback from the audio frame clock. Do not rely on `timeupdate` alone for visual sync.
- **Pull requests**
  - Complete the accessibility checkbox in the pull request template.
  - Describe the keyboard, screen reader, display setting, and language checks you performed.
  - Include before and after screenshots for visual changes when possible.

## Reporting accessibility issues

If you run into an accessibility barrier, please let us know. We treat accessibility reports as expertise, not complaints.

1. **Open an issue** using the [accessibility issue template](https://github.com/KurutoDenzeru/Oatara/issues/new?template=ACCESSIBILITY.md&labels=accessibility).
2. Include, when possible:
   - What you were trying to do and what went wrong.
   - The Oatara screen or feature involved.
   - Steps to reproduce.
   - Your operating system, Oatara version, and assistive technology with versions.
   - A screen recording or screenshot, if you are comfortable sharing one.
   - Severity, using the [defined taxonomy](#severity).

Do not disclose a diagnosis or other personal information. A report does not need personal details to be useful.

### Severity

- **Critical:** Prevents you from completing a core task, for example you cannot record a meeting, read your notes, or restore a trashed item.
- **Serious:** Significant difficulty, but a workaround exists, for example a control is unreachable by keyboard or a dialog has no accessible name.
- **Moderate:** Annoyance or inconsistent experience, for example focus order jumps or a label truncates.
- **Minor:** Minor issue with minimal impact on usability.

Maintainers can assign or confirm severity during triage. Reporters do not need to choose the exact level.

### How we respond

- We will acknowledge the reporter's experience promptly, respectfully, and constructively, and we treat accessibility reports as valuable project expertise rather than complaints.
- We will not require reporters to disclose a diagnosis or other personal information.
- We will explain next steps, known limitations, and relevant dependencies.
- Where possible, we will provide a workaround while a fix is in progress.
- We will provide updates when the status or expected timeline changes.
- We may ask the reporter to confirm that a fix resolves the barrier before closing the issue.
- We will thank the reporter for helping improve the project.

### Resolution expectations

After triage, we assign each issue a severity, owner, and target resolution date.

- **Critical:** Resolve within 30 days.
- **Serious:** Resolve within 60 days.
- **Moderate:** Resolve within 90 days.
- **Minor:** Resolve within 90 days.

These targets begin when the issue is opened. They guide prioritization and are not a guarantee. If we cannot meet a target, we will explain the delay, share any available workaround, and provide a revised target date.

## Ownership and maintenance

Accessibility is owned by the project maintainer.

### Responsibilities

The accessibility owner is responsible for:

- Triaging accessibility reports.
- Tracking accessibility work and known barriers.
- Sharing status updates and escalating unresolved accessibility risks to project maintainers.
- Keeping the project's accessibility documentation current.

## Supported environments

Oatara is a desktop app that uses the system webview. We support:

- **macOS 13.0 and later** using the system WebKit webview.
- **Windows 10 and later** using WebView2.
- **Linux x86_64** with GTK 4 and WebKitGTK 6.0.
- **Input:** keyboard and pointer. Dictation also supports a configurable keyboard shortcut.
- **Languages:** 22 interface languages, including right-to-left layout for Arabic, Persian, Hebrew, and Urdu.
- **Assistive technology:** We have not completed a documented screen reader test matrix. Reports from VoiceOver (macOS), Narrator (Windows), and Orca (Linux) help us verify behavior.

## Known limitations

- Captured meeting images use a time-based description such as "Images: 4 Dec 2026, 10:32". Embedded note images use their filename or a generic label. The app does not yet offer a field for custom image descriptions.
- Live streaming summaries are announced as a writing status. Individual streamed words are not announced as they arrive.
- Transcript playback follows segment timestamps. Word-level highlighting is interpolated inside each segment, so it can drift from the spoken word on long or uneven segments.
- We have not documented a full screen reader test matrix for VoiceOver, Narrator, and Orca. Behavior depends on the operating system webview and its accessibility support.
- Automated axe tests run in a test DOM and skip color contrast. The palette is checked by hand, not by a layout engine.

Please open an accessibility issue if you find a barrier that is not listed here.

## Feedback

Accessibility is an ongoing practice, not a one-time fix. If you have suggestions for improving this statement or our accessibility practices, please open an issue or a pull request. Thank you for helping make Oatara usable by everyone.
