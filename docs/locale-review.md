# Locale review checklist

Oatara ships 22 UI languages. Each file holds the same keys as English.
Machine translation produced the first pass. Native review closes the gap.

## Per locale

- [ ] Open every screen at the smallest window size (1000 × 680).
- [ ] Check for clipped labels, overflowing buttons, and wrapped titles.
- [ ] Read onboarding end to end. Flag unnatural phrasing.
- [ ] Read Settings. Flag technical terms that need local wording.
- [ ] Read meeting views. Flag awkward verbs and unclear hints.
- [ ] Check numbers, dates, and durations in local format.
- [ ] Check RTL locales (ar, fa, he, ur) for mirrored icons and alignment.
- [ ] Confirm the consent text reads clearly and legally in context.
- [ ] Note any term that needs a glossary entry for consistency.

## Status

Structural audit (2026-12-11): every locale holds all 749 English keys.
Zero missing keys, zero extra keys, zero placeholder mismatches.
Long strings identical to English remain only where the term is a brand
name, a loanword, or a technical invariant, except Tagalog: 29 matches
found, 12 plain-English sentences since translated. The rest are brand
names and loanwords. Native-speaker review still closes the gap per locale.

| Locale     | Code | Reviewer | Date | Notes                                                          |
| ---------- | ---- | -------- | ---- | -------------------------------------------------------------- |
| English    | en   | —        | —    | Source                                                         |
| Spanish    | es   | pending  | —    |                                                                |
| Portuguese | pt   | pending  | —    |                                                                |
| French     | fr   | pending  | —    |                                                                |
| German     | de   | pending  | —    |                                                                |
| Italian    | it   | pending  | —    |                                                                |
| Japanese   | ja   | pending  | —    |                                                                |
| Korean     | ko   | pending  | —    |                                                                |
| Chinese    | zh   | pending  | —    |                                                                |
| Hindi      | hi   | pending  | —    |                                                                |
| Indonesian | id   | pending  | —    |                                                                |
| Russian    | ru   | pending  | —    |                                                                |
| Vietnamese | vi   | pending  | —    |                                                                |
| Turkish    | tr   | pending  | —    |                                                                |
| Polish     | pl   | pending  | —    |                                                                |
| Ukrainian  | uk   | pending  | —    |                                                                |
| Tagalog    | tl   | pending  | —    | Structural audit done; English leftovers translated 2026-12-11 |
| Bengali    | bn   | pending  | —    |                                                                |
| Arabic     | ar   | pending  | —    | RTL                                                            |
| Persian    | fa   | pending  | —    | RTL                                                            |
| Hebrew     | he   | pending  | —    | RTL                                                            |
| Urdu       | ur   | pending  | —    | RTL                                                            |

## How to submit fixes

Edit the locale file under `src/i18n/locales/`. Keep placeholders intact.
Run the parity test. It fails on missing keys or placeholder drift.
