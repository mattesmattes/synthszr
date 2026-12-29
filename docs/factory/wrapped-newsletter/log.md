---
station: intake
status: draft
track: quick
feature: wrapped-newsletter
audience: tech
---

# Verlauf: wrapped-newsletter

Ein Eintrag pro Zeile, neueste unten. Art: Fund, Frage, Antwort oder Entscheidung. Bei Entscheidungen steht im Ergebnis „wie empfohlen“, „geändert“ oder „abgelehnt“. Ein senkrechter Strich im Inhalt wird als `\|` geschrieben.

| Datum | Person (Rolle) | Art | Inhalt | Ergebnis |
|---|---|---|---|---|
| 2026-12-29 | PO | Entscheidung | Newsletter-Modul der Website ans Ende von `/wrapped`, nicht in den Film | Auftrag im Chat, Bau beginnt |
| 2026-12-29 | Factory | Fund | `/wrapped` ist statisch, ohne React und bis heute ohne API-Aufrufe; `components/newsletter.tsx` lässt sich nicht einbinden | Nachbau in `public/wrapped/newsletter.js`, Test hält Texte und Anfrage mit dem Website-Modul gleich |
| 2026-12-29 | Factory | Fund | Annahme: vorausgewählte Sprache ist Englisch, weil die Seite `lang="en"` trägt und das Modul die Sprache der Seite vorwählt (`getSignupLanguageOptions`) | Deutsch bleibt einen Klick entfernt |
| 2026-12-29 | Factory | Fund | Review: Die Seite erhebt jetzt E-Mail-Adressen, hatte aber keinen Link zu Datenschutz und Impressum | „Privacy“ und „Imprint“ unter dem Formular ergänzt, Ziele und Wortlaut wie im Footer der Website |
| 2026-12-29 | Factory | Fund | Review: Anmeldungen über den Jahresrückblick sind nicht von anderen zu unterscheiden | Ziel im Brief auf die Summe neuer Abonnenten gestellt; Herkunft erfassen wäre ein eigener Schritt |
| 2026-12-29 | Factory | Fund | Wer bis zum Formular nur mit Rad oder Trackpad gescrollt hat, startet mit dem Klick ins E-Mail-Feld die Musik (`sound.js`, vorhandenes Verhalten) | unverändert, dem PO genannt |
| 2026-12-29 | PO | Entscheidung | Änderungsvorschlag anlegen | Freigabe im Chat |
| 2026-12-29 | PO | Entscheidung | Aufgabe zum Vorschlag anlegen | Freigabe im Chat, Issue 54; die Priorität steht noch aus |
| 2026-12-29 | Factory | Fund | Empfehlung Priorität: Jetzt, weil der Rückblick rund um den Jahreswechsel am ehesten gelesen wird (Einschätzung, nicht gemessen) und keine Arbeit mehr anfällt | dem PO vorgelegt |
| 2026-12-29 09:27 | mattesmattes (PO) | Entscheidung | Priorität: Jetzt | wie empfohlen |
