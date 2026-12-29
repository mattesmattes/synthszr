---
station: verify
status: draft
audience: tech
track: quick
feature: wrapped-newsletter
---

# Evidenz

Alle Läufe am 2026-12-29 auf dem Stand, der als `50ddd946` gesichert ist. Die Ergebnisse sind aus der Ausgabe der Läufe übernommen. Die automatisch angehängte Liste ist entfernt: Sie enthielt Befehle aus früheren, fremden Arbeiten und führte auch den roten Lauf als grün.

## Testläufe

| Lauf | Ergebnis |
|---|---|
| `vitest run tests/lib/wrapped-newsletter.test.ts` vor der Umsetzung | rot, 7 von 7, `expected 'redaktion' to be 'newsletter'` |
| dieselbe Datei nach der Umsetzung | grün, 7 von 7 |
| Gegenprobe: Überschrift auf der Seite geändert | rot, „zeigt dieselben Texte“ |
| Gegenprobe: `ref` aus der Anfrage entfernt | rot, „schickt dieselbe Anfrage“ |
| Nach dem Review: Links und Freigabe des Knopfs | erst rot (2 von 11), dann grün (11 von 11) |
| `pnpm test` mit den Platzhaltern der CI | grün, 2.939 bestanden, 3 übersprungen |

Ohne `ANTHROPIC_API_KEY` scheitern 26 Glossar-Tests („ANTHROPIC_API_KEY fehlt“). Das betrifft jeden frischen Arbeitsstand; die CI setzt `test-key-not-used`.

## Weitere Prüfungen des Profils

| Befehl | Ergebnis |
|---|---|
| `npx tsc --noEmit` | grün |
| `npx eslint tests/lib/wrapped-newsletter.test.ts` | grün; `public/` ist in der ESLint-Konfiguration ausgenommen |
| `pnpm run build` mit Platzhaltern wie in der CI | grün, vor den Korrekturen aus dem Review |
| `next start`, `/wrapped` | 200, Bereich im HTML, `connect-src 'self'` erlaubt den Aufruf |

## Im Browser, Schnittstelle immer ersetzt

| Engine | Breiten | Geprüft |
|---|---|---|
| Chromium | 1440 und 375 px | Laden, Erfolg, Fehler, Sprachwechsel, kein Querscroll, Musikschalter frei |
| System-WebKit | 1440 und 390 px | Laden, Erfolg, gleiche Kartenhöhe in allen Zuständen, kein Querscroll |

## Nicht verifiziert

- Echte Anmeldung gegen die Produktion (bewusst nicht ausgelöst)
- Echtes iPhone und die Safari-App
- CI und Vorschau: siehe Checks am Pull Request
