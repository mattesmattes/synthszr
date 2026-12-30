---
station: review
status: ready
track: quick
feature: leitartikel-mattes
audience: tech
open_high_findings: 0
---

# Review: leitartikel-mattes

## Code- & Security-Prüfung

- Neue API-Route `app/api/admin/leitartikel-mattes/route.ts` prüft `session?.isAdmin` identisch zu `/api/admin/leitartikel`.
- Gemeinsame Erstellungslogik in `lib/leitartikel/create-draft.ts` kapselt DB-Zugriff, eindeutigen Slug, Settings-Speicherung und Bild-Klonen für beide Varianten ohne Code-Duplikation.
- `lib/leitartikel/pipeline.ts` hält beide System-Prompts getrennt (`standard` unverändert, `mattes` nach `mattes-schreibe` mit scharfem Sarkasmus/Zynismus auf Faktenbasis), ergänzt Engagement-Köder in `FORBIDDEN_PATTERNS` und verstärkt den Tonfall-Erhalt im Repair-Prompt.
- `components/admin/posts/helpers.ts` schließt `Leitartikel-Mattes`-Beiträge vom strukturellen Standard-Leitartikel-Fallback aus.
- `lib/ai/use-cases.ts` bleibt import-frei (`tests/lib/use-cases.test.ts`).
- Keine neuen Dependencies, keine DB-Migrationen, keine Secrets oder Env-Änderungen.
- `open_high_findings: 0`.
