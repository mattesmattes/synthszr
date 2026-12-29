---
station: verify
status: draft
audience: tech
track: quick
feature: wrapped-footer
---

# Evidenz

Alle Läufe am 2026-12-29. Die Ergebnisse sind aus der Ausgabe der Läufe übernommen.

## Testläufe

| Lauf | Ergebnis |
|---|---|
| `vitest run tests/lib/wrapped-footer.test.ts` vor der Umsetzung | rot, 4 von 4 (kein Footer auf der Seite) |
| dieselbe Datei nach der Umsetzung | grün, 4 von 4 |
| Gegenprobe: ein Link auf der Seite falsch | rot, „hat dieselben Links“ |
| Gegenprobe: Linktext in `site-footer.tsx` geändert | rot, „hat dieselben Links“ |
| Gegenprobe: Zellenhöhe in `globals.css` geändert | rot, „ordnet die Marken wie die Website an“ |
| Gegenprobe: Höhe einer Marke auf der Seite geändert | rot, „zeigt dieselben Marken“ |
| Nach dem Review: gemeinsame Klasse mit den Grafiken | erst rot (`sw-mark`), nach dem Umbenennen grün, 6 von 6 |
| Gegenprobe: Verkleinerung des Schalters geändert | rot, „teilt und schrumpft den Code-Crash-Schalter“ |
| `pnpm test` mit den Platzhaltern der CI | grün, 2.944 bestanden, 3 übersprungen |

## Weitere Prüfungen des Profils

| Befehl | Ergebnis |
|---|---|
| `npx tsc --noEmit` | grün |
| `npx eslint` für beide Testdateien | grün; `public/` ist in der ESLint-Konfiguration ausgenommen |
| `pnpm run build` gegen einen lokalen Stub | grün, nach den Korrekturen aus dem Review |

## Im Browser

| Engine | Breiten | Geprüft |
|---|---|---|
| Chromium | 320, 390, 600 und 1440 px | Lage und Größe der Marken gleich wie im Footer von `/en/glossary` auf der Live-Seite, kein Querscroll, Musikschalter 24 px über dem Footer |
| System-WebKit | 390 und 1440 px | dieselben Maße wie Chromium |

Alle acht Ziele unter `/en/…` antworten auf der Live-Seite mit 200.

## Nicht verifiziert

- Echtes iPhone und die Safari-App
- CI und Vorschau: siehe Checks am Pull Request
