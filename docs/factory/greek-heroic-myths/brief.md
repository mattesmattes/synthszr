---
station: intake
status: ready
track: quick
feature: greek-heroic-myths
audience: po
issue: 52
priority: now
value_who: Leserinnen und Leser von Synthszr auf Website und im Newsletter
value_signal: Anteil generierter Cover- und Artikelbilder ohne wiederkehrende Tisch-Szenen und mit abwechslungsreichen Motiven aus griechischen Heldensagen
value_source: Sichtkontrolle der täglichen Beiträge im Redaktionsbereich
value_direction: hoch
value_baseline: Viele Artikelbilder zeigen Figuren an einem Tisch oder wiederholen wenige bekannte Mythen
value_target: Keine Tisch-Szenen und sichtbare Motiv-Vielfalt über alle Artikelbilder eines Beitrags
value_window: 14 Tage
value_guardrail: Keine Verschlechterung der Bildqualität, weiterhin verlässliche Firmenlogos und Inschriften
risk_assumption: Das Bildmodell wählt aus fünf konkreten Heldensagen-Vorschlägen pro Artikel eine passende Szene statt auf einen Tisch auszuweichen
risk_test: Sichtkontrolle der nächsten täglichen Ausgaben nach dem Livegang
risk_stop: Bei unpassenden oder unruhigen Motiven Rückkehr zur gesicherten Vorlage in den Bildeinstellungen
---

# Mehr griechische Heldensagen statt Tisch-Szenen

## Worte des PO

Bei den Motiven für die Artikelbilder und das große Cover-Bild werden zu viele Situationen gezeigt, in denen Figuren an einem Tisch stehen und dort etwas betrachten. Stattdessen soll die Geschichte des Beitrags auf Basis der großen antiken griechischen Heldensagen illustriert werden — nicht nur Kämpfe, sondern die volle Breite aus Dutzenden bekannten Sagen, damit sich nicht immer dieselben drei Geschichten wiederholen.

## Lesart der Factory

Die Bildvorlage in der Datenbank verbietet ab sofort ausdrücklich Tisch-, Werkbank-, Schreibtisch- und Besprechungsszenen. Zusätzlich ergänzt ein festes Verzeichnis mit 54 unterschiedlichen griechischen Heldensagen (22 Kampf- und Konfrontationsszenen sowie 32 nicht-kämpferische Heldentaten wie Seefahrten, Fluchten, Rätsel, Wettläufe, Rettungen und Kraftakte) jeden Bildauftrag um fünf passende, wechselnde Motivvorschläge. Innerhalb eines Beitrags wiederholen sich die Vorschläge zwischen den einzelnen Artikelbildern nicht.

## Warum der kurze Weg gilt

1. **Wert klar:** Mehr visuelle Abwechslung und stärkere Bildgeschichten zu jedem Beitrag.
2. **Kleiner abgeschlossener Schritt:** Nur das neue Sagen-Verzeichnis, die Übergabe an die Bildgenerierung, die Wiederholungssperre je Beitrag und automatische Tests.
3. **Berührt nichts anderes:** Keine Änderungen an Texten, Layouts, Datenstruktur oder anderen Funktionen.
4. **Vollständig umkehrbar:** Die bisherige Bildvorlage ist gesichert, und der Code lässt sich einzeln zurücknehmen.
