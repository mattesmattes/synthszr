---
station: intake
status: draft
track: quick
feature: wrapped-footer
audience: tech
---

# Verlauf: wrapped-footer

Ein Eintrag pro Zeile, neueste unten. Art: Fund, Frage, Antwort oder Entscheidung. Bei Entscheidungen steht im Ergebnis „wie empfohlen“, „geändert“ oder „abgelehnt“. Ein senkrechter Strich im Inhalt wird als `\|` geschrieben.

| Datum | Person (Rolle) | Art | Inhalt | Ergebnis |
|---|---|---|---|---|
| 2026-12-29 | PO | Entscheidung | Der Footer der Website fehlt am Ende von `/wrapped` | Auftrag im Chat, Bau beginnt |
| 2026-12-29 | Factory | Fund | `/wrapped` ist statisch; `components/site-footer.tsx` lässt sich nicht einbinden | Nachbau in `index.html` und `style.css`, Test vergleicht mit `SiteFooter` und `globals.css` |
| 2026-12-29 | Factory | Fund | Annahme: keine Sprachauswahl, weil es `/wrapped` nur auf Englisch gibt und die Sprachliste der Website aus der Datenbank kommt | Links zeigen auf `/en/…` |
| 2026-12-29 | Factory | Fund | Annahme: Schrift bleibt Midnight Sans wie auf der ganzen Seite, nicht IBM Plex Serif wie auf der Website | Farben, Marken, Reihenfolge und Innenabstände wie im Original |
| 2026-12-29 | Factory | Fund | „Privacy“ und „Imprint“ unter dem Formular waren der Ersatz für den fehlenden Footer | entfernt, beide stehen im Footer |
| 2026-12-29 | Factory | Fund | Abstand zwischen Anmeldung und Seitenende verkleinert (von mindestens 144 auf 96 px), der Musikschalter steht dort mit 28 px nach oben und 24 px nach unten; auf der Website sind es 48 px bis zum Footer | bewusst größer, damit der Schalter Platz hat |
| 2026-12-29 | Factory | Fund | Review: Die Klasse `sw-mark` gehörte schon zu den Grafiken (`solid.js`), die Footer-Regel traf sie während des 3D-Aufbaus mit | umbenannt in `sw-logo`, Test verhindert gemeinsame Klassen |
| 2026-12-29 | PO | Entscheidung | Änderungsvorschlag und Aufgabe anlegen | Freigabe im Chat, Issue 55; die Priorität steht noch aus |
| 2026-12-29 | Factory | Fund | Empfehlung Priorität: Jetzt, weil der Rückblick rund um den Jahreswechsel am ehesten gelesen wird (Einschätzung, nicht gemessen) und keine Arbeit mehr anfällt | dem PO vorgelegt |
| 2026-12-29 10:09 | mattesmattes (PO) | Entscheidung | Priorität: Jetzt | wie empfohlen |
