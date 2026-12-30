---
station: verify
status: ready
track: quick
feature: leitartikel-mattes
audience: tech
---

# Evidence: leitartikel-mattes

## Analyse des bestehenden Leitartikel-Flows

- `lib/leitartikel/pipeline.ts`: Wandelt TipTap-JSON → Markdown → LLM (Stil 01) → `validateLeitartikelMarkdown` (bis zu 2 Repair-Runden) → `markdownToTiptapServer` → `restorePreservedHeadingAttrs` → `stripUnexpectedLinkMarks` → `linkPostContent`.
- `app/api/admin/leitartikel/route.ts`: GET liest `settings.leitartikel_post_ids`, POST erzeugt Entwurf (`-leitartikel`, `(Leitartikel)`), speichert ID und klont abgeschlossene `post_images`.
- `components/admin/posts/helpers.ts`: `isLeitartikelPost` prüft ID-Set, Slug, Titel und strukturellen Fallback (`>= 2` H2 ohne `Synthszr Take`).
- `app/admin/page.tsx`: Lädt `/api/admin/leitartikel`, zeigt `<Newspaper />` (orange + `<Check />` nach Erstellung).
- `lib/ai/use-cases.ts` + `components/admin/settings/types.ts`: Use Case `leitartikel` unter `Content-Erstellung`.

## Verifikation (2026-12-30)

- `npx vitest run tests/lib/leitartikel-indicator.test.ts tests/lib/leitartikel-validator.test.ts tests/lib/leitartikel-dom-processors.test.ts tests/lib/use-cases.test.ts`: **4/4 Testdateien, 25/25 Tests bestanden** (`use-cases`: 3, `leitartikel-indicator`: 7, `leitartikel-validator`: 6, `leitartikel-dom-processors`: 9).
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**.
