---
station: review
status: ready
track: quick
feature: leitartikel-timeout-fix
audience: tech
open_high_findings: 0
---

# Review: leitartikel-timeout-fix

## Code- & Security-Prüfung

- `buildAnthropicMessageParams` nutzt `getModelCapabilities(modelId)` konsistent zu `lib/claude/pipeline/model-caller.ts` und `lib/podcast/intermezzo.ts`: `thinking: { type: 'disabled' }` bzw. Fallback `output_config: { effort: 'low' }` bei Modellen ohne `disabled`.
- `MAX_REPAIR_TIME_BUDGET_MS = 220_000` verhindert harte 300-Sekunden-Timeouts und stellt sicher, dass ein bereits erzeugter Entwurf gespeichert wird.
- `findNominalizedOrSubjectQuotes` prüft präzise auf Subjekt-Position (Zitat+Verb, Artikel+Zitat+Verb) und Slogan-Zitate (≥ 3 Wörter oder ≥ 2 Wörter mit Pronomen), sodass zitierte Einzelbegriffe aus Quellen keine Repair-Schleife mehr auslösen.
- Keine neuen Endpunkte, Dependencies, DB-Änderungen oder Secrets.
- `open_high_findings: 0`.
