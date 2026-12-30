---
station: intake
status: ready
track: quick
feature: cover-dither-fix
audience: po
issue: 58
priority: now
value_who: Leserinnen und Leser von Synthszr auf der Website
value_signal: Scharfes Titelbild ohne Streifen- oder Karomuster bei jedem Zoomfaktor und jeder Bildschirmauflösung
value_source: Sichtkontrolle des Titelbilds auf Startseite und Beitragsseiten
value_direction: hoch
value_baseline: Bei skalierter Darstellung verdoppelt der Browser einzelne Pixelspalten und Pixelzeilen, sodass ein Karomuster entsteht; auf einfachen Bildschirmen wird das Punktraster weichgerechnet
value_target: Gleichmäßiges, sauberes Punktraster ohne Streifenmuster auf Startseite, Beitragsseiten und einfachen Bildschirmen
value_window: 14 Tage
value_guardrail: Desktop zeigt weiterhin das Querformat-Titelbild, Mobilgeräte weiterhin das mobile Titelbild; Artikelbilder und Newsletter bleiben unverändert
risk_assumption: Der Wechsel auf die automatische Bilddarstellung und die Auslieferung der Original-Rastergrafik verhindern sowohl Streifen bei Zoom als auch Weichzeichnung auf einfachen Bildschirmen
risk_test: Automatische Prüfung der Darstellungseinstellungen sowie Sichtkontrolle nach dem Livegang
risk_stop: Falls das Punktraster auf einem Gerät unschärfer wirkt als erwartet, lässt sich die einzelne Stilregel sofort zurücksetzen
---

# Streifenmuster im Titelbild der Website beheben

## Worte des PO

Seit einigen Tagen zeigt das große Titelbild auf der Website ein störendes Raster- und Streifenmuster. Die kleinen Artikelbilder und die Darstellung im Newsletter sind hingegen einwandfrei.

## Lesart der Factory

Die Originaldatei im Speicher ist fehlerfrei. Zwei Einstellungen in der Website-Darstellung verursachten den Effekt:
1. Die erzwungene pixelgenaue Skalierung verdoppelt bei nicht-ganzzahligen Größen (etwa bei leichtem Zoom oder skalierten Bildschirmen) periodisch einzelne Pixelspalten und Pixelzeilen. Im untersuchten Bildschirmfoto wurden 205 Spalten und 112 Zeilen verdoppelt, was das sichtbare Karomuster erzeugte.
2. Die automatische Bildoptimierung der Website rechnete das zweifarbige Punktraster auf einfachen Bildschirmen in ein verlustbehaftetes Bildformat um, wodurch die Punkte verschwammen.

Die kleinen Artikelbilder blieben sauber, weil sie bereits die Originaldatei unverändert ausliefern und auf exakte Größe gerendert werden.

## Warum der kurze Weg gilt

1. **Wert klar:** Beseitigt das sichtbare Streifenmuster im wichtigsten Bild der Website.
2. **Kleiner abgeschlossener Schritt:** Nur drei Darstellungsdateien und eine automatische Prüfung.
3. **Berührt nichts anderes:** Newsletter, Artikelbilder, Bildgenerierung und Datenbank bleiben unberührt.
4. **Vollständig umkehrbar:** Kleiner, gezielter Änderungsvorschlag.
