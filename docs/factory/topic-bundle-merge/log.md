---
station: intake
status: ready
track: quick
feature: topic-bundle-merge
audience: tech
---

# Log: topic-bundle-merge

| Datum | Person / Rolle | Art | Inhalt | Ergebnis |
|---|---|---|---|---|
| 2026-12-30 | Mattes (PO) | Fund | Futurism + 3 Techmeme-Quellen (alle `Thema des Tages`) wurden im Draft `4614265d` als zwei getrennte Abschnitte generiert | Auftrag erteilt |
| 2026-12-30 | Factory | Fund | Ursache: Google `gemini-embedding-001` HTTP 402 → `attachManualToStories` fiel still ohne Zuordnung zurück, selbst bei nur einer aktiven `topic`-Story | bestätigt |
| 2026-12-30 | Factory | Entscheidung | Quick-Track: Einzel-Story-Regel ohne API + deterministischer lexikalischer Fallback bei >= 2 Stories; `recap`/`cover_story`/`deep_dive`/`long_read` bündeln bereits strikt 1 Label = 1 Abschnitt | wie empfohlen |
