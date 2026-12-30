---
station: verify
status: ready
track: quick
feature: leitartikel-mattes-icon
audience: tech
---

# Evidence: leitartikel-mattes-icon

## Umsetzung (2026-12-30)

- Vorlage: `public/cc-box-mattes.png` (nach hinten geschwungene Haartolle, runde Brille, trockenes Lächeln).
- Neues Inline-SVG `components/admin/posts/mattes-head-icon.tsx` (`viewBox="0 0 32 32"`, `currentColor` + `fill-background` für das MS-Schild).
- Einbindung in `app/admin/page.tsx` mit `h-[26px] w-[26px]` und `<Check />` oben rechts (`-top-0.5 -right-1`).

## Verifikation (2026-12-30)

- Vorschau-Render via `sharp` bei `208px` (rot & orange) sowie `52px` (Retina 2× von `26px`) visuell geprüft; dünnere runde Brille, geschwungene Haartolle, trockenes Lächeln und `MS`-Schild sauber lesbar.
- `npx vitest run tests/lib/leitartikel-indicator.test.ts`: **1/1 Testdatei, 7/7 Tests bestanden**.
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**.
