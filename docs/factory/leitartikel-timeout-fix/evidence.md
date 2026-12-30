---
station: verify
status: ready
track: quick
feature: leitartikel-timeout-fix
audience: tech
---

# Evidence: leitartikel-timeout-fix

## Live-Protokoll (2026-12-30, Deployment `dpl_6zWcyZUQms8oe9D3vifgF9vmf1qk`)

- `18:16:41.322`: `[ModelConfig] leitartikel_mattes → claude-opus-4-8 (FALLBACK default)`
- `18:19:00.043` (~139 s): `[Leitartikel-Mattes] Versuch 1 hatte 2 Regelverstöße — starte Repair: ['Verbotenes Muster Totes Füllwort („künftig“)', 'Zitat als Substantiv oder Satzsubjekt gefunden („ein „falsches Ziel““, „eine „Scheißshow““, „ein „schlechtes Modell““)...']`
- `18:21:18.569` (~138 s): `[Leitartikel-Mattes] Versuch 2 hatte 1 Regelverstöße — starte Repair: ['Zitat als Substantiv oder Satzsubjekt gefunden („eine „Scheißshow““, „eine „unautorisierte  ““, „Das „Ich““)...']`
- `18:21:41.215` (300 s): `Vercel Runtime Timeout Error: Task timed out after 300 seconds`

## Verifikation (2026-12-30)

- `npx vitest run tests/lib/leitartikel-validator.test.ts tests/lib/leitartikel-indicator.test.ts tests/lib/leitartikel-dom-processors.test.ts tests/lib/model-capabilities.test.ts`: **4/4 Testdateien, 71/71 Tests bestanden** (`model-capabilities`: 22, `leitartikel-indicator`: 7, `leitartikel-validator`: 33, `leitartikel-dom-processors`: 9).
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**.
