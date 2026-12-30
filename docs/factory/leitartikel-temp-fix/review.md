---
station: review
status: ready
track: quick
feature: leitartikel-temp-fix
audience: tech
open_high_findings: 0
---

# Review: leitartikel-temp-fix

## Code- & Security-Prüfung

- `lib/leitartikel/pipeline.ts` nutzt nun das bestehende `getModelCapabilities(modelId).rejectsSampling` aus `lib/claude/model-capabilities.ts` über den puren Helfer `buildAnthropicMessageParams`.
- Kein Sonderfall-Patch: identische Single Source of Truth wie in `lib/claude/pipeline/model-caller.ts`.
- Keine neuen Endpunkte, Dependencies, DB-Änderungen oder Secrets.
- `open_high_findings: 0`.
