---
station: intake
status: draft
track: quick
feature: wrapped-footer
issue: 55
audience: po
priority: now
value_who: Besucher des Jahresrückblicks synthszr.com/wrapped, die am Ende der Seite angekommen sind
value_signal: Wege vom Ende des Jahresrückblicks auf die Website
value_source: automatischer Vergleich mit dem Footer der Website, läuft bei jeder Änderung
value_direction: steigen
value_baseline: 2 von 8 Links (nur Datenschutz und Impressum), keine Marken
value_target: 8 von 8 Links und alle vier Marken
value_window: 1 Tage
value_guardrail: Grafiken, Musik, Filme und Newsletter-Anmeldung bleiben unverändert
risk_assumption: Der Footer lässt sich auf der eigenständigen Seite nachbauen, ohne vom Original abzuweichen
risk_test: Ein Test liest beide Footer und vergleicht Links, Marken und Anordnung
risk_stop: Der Nachbau bräuchte Bausteine, die es auf dieser Seite nicht gibt
---

# Footer der Website am Ende des Jahresrückblicks

## Deine Worte

> Es fehlt auch der Footer am Ende der Seite.

## So haben wir es verstanden

Der Jahresrückblick hört nach der Newsletter-Anmeldung einfach auf. Künftig steht dort derselbe Footer wie auf allen anderen Seiten: die vier Marken und darunter die Links zu den Bereichen der Website, zu Impressum und Datenschutz.

## Was wir selbst herausgefunden haben

- Der Jahresrückblick hatte noch nie einen Footer. Er ist eine eigenständige Seite ohne die Bausteine der Website, der Footer wird dort deshalb nachgebaut (Quelle: `public/wrapped/index.html`, `components/site-footer.tsx`).
- Die Sprachauswahl des Footers entfällt: Den Jahresrückblick gibt es nur auf Englisch.
- Die kleinen Links zu Datenschutz und Impressum unter der Anmeldung waren ein Ersatz für den fehlenden Footer. Sie stehen jetzt im Footer, wie auf der Website.

## Dein Vorschlag zur Lösung

Den Footer ergänzen.

## Woran wir merken, dass es wirkt

Vom Ende des Jahresrückblicks führen alle acht Links und alle vier Marken des Website-Footers weiter, heute sind es zwei Links. Wie oft jemand darauf klickt, zählen wir auf dieser Seite nicht.

## Was wir annehmen und zuerst prüfen

Wir nehmen an, dass der Nachbau dem Original gleicht. Ein Test vergleicht Links, Marken und Anordnung mit dem Footer der Website und schlägt an, sobald sich davon etwas ändert. Farben und Außenabstände vergleicht er nicht.

## Was nicht kaputtgehen darf

- Der Musikschalter unten rechts, er darf den Footer nicht verdecken
- Die Newsletter-Anmeldung
- Grafiken und beide Filme

## Ganzer oder kurzer Weg

| Frage | Antwort | Beleg |
|---|---|---|
| Ist klar, wem es nützt und wie? | ja | Steht im Auftrag: Der Footer fehlt am Ende der Seite |
| Ist es ein kleiner, abgeschlossener Schritt? | ja | Ein Bereich in `public/wrapped/`, kein Folgeschritt |
| Bleibt alles andere unberührt? | ja | Nur Dateien dieser einen Seite; der Footer der Website bleibt, wie er ist |
| Lässt es sich vollständig zurücknehmen? | ja | Nichts wird gelöscht oder gespeichert |

Weg: kurzer Weg, weil alle vier Antworten sicher ja sind.

## Was noch offen ist

- Nichts.
