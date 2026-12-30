---
station: review
status: ready
track: quick
feature: leitartikel-mattes-deslop
audience: tech
open_high_findings: 0
---

# Review: leitartikel-mattes-deslop

## Code- & Security-Prüfung

- Prompt-Anpassungen und deterministische Prüfungen gelten strikt für `variant === 'mattes'`; der Standard-Leitartikel bleibt unverändert (rückwärtskompatibler optionaler 5. Parameter in `validateLeitartikelMarkdown`).
- `findNominalizedOrSubjectQuotes` entfernt Markdown-Links vor dem Scannen, ignoriert Bindestrich-Komposita (`Das „Buy“-Rating`) sowie bekannte Mediennamen und fängt Determinierer+Zitat und Zitat+Verb-Subjektkonstrukte deterministisch ab.
- Alle `MATTES_FORBIDDEN_PATTERNS` arbeiten ohne verschachtelte Quantifizierer (kein ReDoS-Risiko).
- Keine neuen Endpunkte, Dependencies, DB-Änderungen oder Secrets.
- `open_high_findings: 0`.
