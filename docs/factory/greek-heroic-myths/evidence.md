---
station: verify
status: ready
track: quick
feature: greek-heroic-myths
audience: tech
---

# Evidence: greek-heroic-myths

## Lokale Prüfläufe (2026-12-29)

- `npx vitest run tests/lib/greek-myths.test.ts`: **7/7 bestanden** (`9 ms`)
  - Katalogumfang ≥ 50, eindeutige IDs, ausgeglichene Mischung Kampf / Nicht-Kampf (jeweils ≥ 30 %)
  - Keine Tisch-/Werkbank-Klischees in irgendeiner Szenenbeschreibung
  - DE/EN-Themenerkennung für Security, Regulierung, Infrastruktur, Modell-Launches und Risiko/Hybris
  - 40 eindeutige Mythen über 8 aufeinanderfolgende Artikel mit geteiltem `excludeIds`-Set
  - Sauberer Pool-Fallback bei Erschöpfung
  - Korrekte Prompt-Injektion (`{mythPalette}`, vor `STYLE:`, Fallback)
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**

## GitHub Checks auf PR #52 (Commit `586b7d97`)

- `ci / Prüfen`: **SUCCESS**
- `Security Scan` (`Secret Scan`, `CodeQL Analysis`, `Dependency Audit`, `Semgrep Scan`, `TypeScript Check`, `Unit Tests`): **SUCCESS**
- `Vercel` Preview Deployment & `Vercel Security Review`: **SUCCESS**
- `factory-gates`: **FAILURE** (ursprünglich fehlende Quick-Track-Artefakte + Wort `api` in PR-Beschreibung — mit diesem Commit behoben)

## Supabase-Zustand (2026-12-29)

- Backup angelegt: `dcaf28ce-8edc-4b8d-b4a3-c5304a7903fa` (`Greek Myths — OpenAI Image 2 (Backup 20261229-pre-heroic-myths)`, `is_active: false`)
- Aktiver Prompt aktualisiert: `ec3403b5-31ee-4bfc-9e05-7c8cbdb611b0` (`Greek Myths — OpenAI Image 2`, `is_active: true`, explizites Tisch-/Werkbank-Verbot)

## Nicht verifiziert

- Visuelle Stichprobe neuer Live-Cover und Artikel-Thumbnails nach Merge erfolgt in den nächsten täglichen Ausgaben (siehe `value_window: 14 Tage`).
