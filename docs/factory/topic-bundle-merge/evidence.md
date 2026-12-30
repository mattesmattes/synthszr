---
station: verify
status: ready
track: quick
feature: topic-bundle-merge
audience: tech
---

# Evidence: topic-bundle-merge

## Reproduktion (2026-12-30)

- Live-Draft `4614265d-a1a8-4122-b958-05effacacf56` enthielt zwei getrennte `topic`-Abschnitte zum selben Google-Gemini-Diebstahl:
  - Abschnitt 1: `ebb038d6-63c8-4863-b197-3e95f3f507f2` (Futurism, `bundle_type: 'topic'`, `techmeme_story: null`)
  - Abschnitt 2: `5df22603-ba2c-4595-93a4-8174d580b37d`, `ca4cfa78-2511-4854-a797-bdf2bc5ca058`, `8613fe99-705d-4f15-b977-44d8b28194da` (3 Techmeme-Quellen zur einzigen aktiven `topic`-Story)
- Ursache: `attachManualToStories()` war ausschließlich von Google `gemini-embedding-001` abhängig (aktuell `HTTP 402 prepayment credits depleted`) und ließ Handmarkierungen im Fehlerfall still unzugeordnet stehen.

## Verifikation (2026-12-30)

- `npx vitest run tests/lib/bundle-attach.test.ts tests/lib/bundle-units-multi.test.ts tests/lib/bundle-aware-selection.test.ts tests/lib/bundle-alternative.test.ts`: **4/4 Testdateien, 70/70 Tests bestanden** (`bundle-attach`: 20, `bundle-aware-selection`: 27, `bundle-units-multi`: 14, `bundle-alternative`: 9)
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**
- `python3 .github/scripts/factory_gates.py check`: **bestanden** (`Artefakte`, `Wert-Signal`, `PO-Texte`, `Harness-Integrität`)
