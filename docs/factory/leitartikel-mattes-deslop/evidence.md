---
station: verify
status: ready
track: quick
feature: leitartikel-mattes-deslop
audience: tech
---

# Evidence: leitartikel-mattes-deslop

## Ursache (2026-12-30)

- Der `mattes`-Systemprompt in `lib/leitartikel/pipeline.ts` enthielt selbst noch die Echo-Auslöser `ehrliche Seitenhiebe`, `Ehrliche Unsicherheit` und `(überraschenderweise ohne Pressemitteilung dazu)`.
- `validateLeitartikelMarkdown` hatte noch keine `mattes`-spezifischen Pattern-Checks für `ehrlich`/Haltungsadverbien/Ankündigungsfloskeln und keine Erkennung für substantivierte Zitate oder Zitate als grammatische Subjekte.

## Verifikation (2026-12-30)

- `npx vitest run tests/lib/leitartikel-validator.test.ts tests/lib/leitartikel-indicator.test.ts tests/lib/leitartikel-dom-processors.test.ts tests/lib/use-cases.test.ts`: **4/4 Testdateien, 45/45 Tests bestanden** (`use-cases`: 3, `leitartikel-indicator`: 7, `leitartikel-validator`: 26, `leitartikel-dom-processors`: 9).
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**.
