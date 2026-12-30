---
station: verify
status: ready
track: quick
feature: leitartikel-temp-fix
audience: tech
---

# Evidence: leitartikel-temp-fix

## Ursache (2026-12-30)

- Live-Screenshot nach Merge von #59: `400 invalid_request_error: \`temperature\` is deprecated for this model.` (`req_011CiYEBMNYSdnYv4CLTBEhG`).
- `lib/leitartikel/pipeline.ts` übergab `temperature` unconditionally an `anthropic.messages.create(...)`, obwohl `defaultModel` für `leitartikel_mattes` `claude-opus-4-8` ist und `lib/claude/model-capabilities.ts` ab Opus 4.7 `rejectsSampling: true` meldet.

## Verifikation (2026-12-30)

- `npx vitest run tests/lib/leitartikel-validator.test.ts tests/lib/leitartikel-indicator.test.ts tests/lib/leitartikel-dom-processors.test.ts tests/lib/model-capabilities.test.ts`: **4/4 Testdateien, 47/47 Tests bestanden** (`model-capabilities`: 22, `leitartikel-indicator`: 7, `leitartikel-validator`: 9, `leitartikel-dom-processors`: 9).
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**.
