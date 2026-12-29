---
station: review
status: draft
track: quick
feature: wrapped-newsletter
audience: tech
open_high_findings: 0
---

# Review: Newsletter-Anmeldung am Ende des Jahresrückblicks

Geprüft: Arbeitsstand über `ca2492cf` gegen `brief.md`. Reviewer: code-reviewer, security-reviewer. Beide sahen nur Diff, Brief und Quellen.

## Findings

| ID | Schweregrad | Reviewer | Stelle | Befund | Status |
|---|---|---|---|---|---|
| F-1 | hoch | code | `brief.md` | Ziel nicht messbar, Herkunft der Anmeldung wird nicht erfasst | behoben: Ziel auf die Summe neuer Abonnenten gestellt |
| F-2 | mittel | security | `public/wrapped/index.html` | Formular ohne Link zu Datenschutz und Impressum | behoben, mit Test |
| F-3 | niedrig | code | `tests/lib/wrapped-newsletter.test.ts` | Knopftext und Ersatzmeldungen nicht verglichen | behoben |
| F-4 | niedrig | code | `public/wrapped/index.html` | Absenden vor dem Laden des Skripts zeigt rohes JSON | behoben: Knopf erst mit Skript frei, mit Test |
| F-5 | niedrig | code | `public/wrapped/style.css` | Fehler-Rot am dunklen Verlaufsende unter 4,5:1 | behoben: `#8A0014`, 5,06:1 |
| F-6 | niedrig | code | `public/wrapped/sound.js` | Klick ins Feld startet die Musik | offen, vorhandenes Verhalten, PO entscheidet |
| F-7 | niedrig | security | außerhalb dieses Diffs | Ältere Hinweise zur vorhandenen Anmeldung, von dieser Änderung nicht eingeführt | nicht Teil des Auftrags; Einzelheiten hat der PO direkt bekommen, weil das Repo öffentlich ist |

## Wert-Signal messbar

Ja, als Summe neuer Abonnenten je Tag; nicht je Herkunft.

## Runden

- Runde 1: 7 Einträge, davon 1 ab hoch. Die Korrekturen sind mit Tests und im Browser geprüft, nicht erneut durch die Reviewer.
