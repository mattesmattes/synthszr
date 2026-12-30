---
station: intake
status: ready
track: quick
feature: leitartikel-temp-fix
audience: tech
---

# Log: leitartikel-temp-fix

| Datum | Person / Rolle | Art | Inhalt | Ergebnis |
|---|---|---|---|---|
| 2026-12-30 | Mattes (PO) | Fund | HTTP 400 `\`temperature\` is deprecated for this model.` beim Klick auf Leitartikel-Mattes | bestätigt |
| 2026-12-30 | Factory | Entscheidung | `getModelCapabilities(modelId).rejectsSampling` in `lib/leitartikel/pipeline.ts` über `buildAnthropicMessageParams` nutzen | umgesetzt |
