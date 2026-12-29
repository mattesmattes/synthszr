---
station: intake
status: draft
track: quick
feature: wrapped-newsletter
issue: 54
audience: po
priority: now
value_who: Besucher des Jahresrückblicks synthszr.com/wrapped, die den Newsletter noch nicht lesen
value_signal: neue Abonnenten je Tag
value_source: Admin, Statistik; zählt alle Anmeldungen zusammen, die Herkunft „Jahresrückblick“ wird nicht einzeln erfasst
value_direction: steigen
value_baseline: Mittel der 14 Tage davor, am Tag des Livegangs ablesen
value_target: über dem Mittel der 14 Tage davor
value_window: 14 Tage
value_guardrail: Aufbau und Tempo der Grafiken, Musik und Filme bleiben unverändert
risk_assumption: Die Anmeldung der Website lässt sich auf der eigenständigen Seite ohne neue Schnittstelle nutzen
risk_test: Ein Test schickt das Formular ab und vergleicht die Anfrage mit der des Website-Moduls
risk_stop: Die vorhandene Schnittstelle lehnt Anfragen dieser Seite ab
---

# Newsletter-Anmeldung am Ende des Jahresrückblicks

## Deine Worte

> Addiere am Ende der /wrapped page noch das Newsletter-Subscription-Modul aus der Website. Baue diesen Bereich aber nicht in den Film ein, sondern nur auf der /wrapped page.

## So haben wir es verstanden

Wer den Jahresrückblick bis zum Ende liest, kann den Newsletter heute nicht abonnieren. Künftig steht dort das Anmeldefeld der Website: gleiche Texte, gleiche Sprachwahl, gleiche Bestätigungsmail. Die Filme bleiben, wie sie sind.

## Was wir selbst herausgefunden haben

- Der Jahresrückblick ist eine eigenständige Seite ohne die Bausteine der Website; das Anmeldefeld wird dort deshalb nachgebaut (Quelle: `public/wrapped/index.html`, `components/newsletter.tsx`).
- Die Anmeldung selbst gibt es schon, sie wird unverändert mitbenutzt (Quelle: die Schnittstelle, die auch `components/newsletter.tsx` aufruft).
- Die Filme sind fertige Dateien außerhalb des Projekts und lesen die Seite nicht ein.

## Dein Vorschlag zur Lösung

Das Anmeldefeld der Website ans Ende der Seite setzen, nicht in den Film.

## Woran wir merken, dass es wirkt

In den 14 Tagen nach dem Start kommen je Tag mehr neue Abonnenten dazu als in den 14 Tagen davor, ohne dass Grafiken, Musik oder Filme sich ändern. Gezählt wird die Summe aller Anmeldungen: Wer genau über den Jahresrückblick kam, lässt sich nicht ablesen.

## Was wir annehmen und zuerst prüfen

Wir nehmen an, dass die vorhandene Anmeldung auch von dieser Seite aus funktioniert. Ein Test vergleicht die abgeschickten Angaben mit denen der Website.

## Was nicht kaputtgehen darf

- Der Aufbau der Grafiken und der Übergang von 3D zu 2D
- Die Musik und ihr Schalter unten rechts
- Beide Filme

## Ganzer oder kurzer Weg

| Frage | Antwort | Beleg |
|---|---|---|
| Ist klar, wem es nützt und wie? | ja | Steht im Auftrag: Anmeldung am Ende des Jahresrückblicks |
| Ist es ein kleiner, abgeschlossener Schritt? | ja | Ein neuer Bereich in `public/wrapped/`, kein Folgeschritt |
| Bleibt alles andere unberührt? | ja | Keine Änderung an Daten, Rechten oder Schnittstellen; die vorhandene Anmeldung wird nur aufgerufen |
| Lässt es sich vollständig zurücknehmen? | ja | Nur Dateien der Seite; nichts wird gelöscht |

Weg: kurzer Weg, weil alle vier Antworten sicher ja sind.

## Was noch offen ist

- Nichts.
