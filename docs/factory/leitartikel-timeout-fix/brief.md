---
station: intake
status: ready
track: quick
feature: leitartikel-timeout-fix
audience: po
issue: 63
priority: now
value_who: Redaktion von Synthszr
value_signal: Nach Klick auf das Mattes-Kopf-Symbol wird der neue Entwurf zügig fertiggestellt und erscheint zuverlässig in der Beitragsübersicht
value_source: Zeitmessung und Protokolleintrag im Live-Betrieb sowie sichtbarer Entwurf in der Beitragsübersicht
value_direction: hoch
value_baseline: Das Modell benötigte durch den aktivierten Denkmodus rund 139 Sekunden je Durchgang; Fehlalarme bei normalen zitierten Begriffen lösten zwei volle Nachbesserungsrunden aus, sodass der Server nach 300 Sekunden abbrach, bevor der Entwurf gespeichert wurde
value_target: Abgeschalteter Denkmodus (oder niedrige Denkstufe) für deutlich schnellere Antwortzeiten, klares Zeitbudget vor jeder Nachbesserungsrunde und präzisere Erkennung von echten Zitat-Subjekten ohne Fehlalarme
value_window: 14 Tage
value_guardrail: Echte verbotene Zitat-Konstrukte und Füllwörter werden weiterhin abgefangen; der Standard-Leitartikel und bereits erzeugte Beiträge bleiben unberührt
risk_assumption: Das Abschalten des Denkmodus verkürzt jeden Durchgang deutlich unter eine Minute, und das Zeitbudget rettet den bereits fertigen Text selbst bei langsamen Antworten
risk_test: Automatisierte Prüfungen für Modell-Einstellungen, Fehlalarme und echte Zitat-Verstöße sowie anschließender Test im Admin-Bereich
risk_stop: Falls die Textqualität ohne Denkmodus spürbar abfällt, lässt sich gezielt eine niedrige Denkstufe aktivieren
---

# Zeitüberschreitung beim Mattes-Kopf-Symbol beheben

## Worte des PO

Nach dem Klick auf das Kopf-Symbol wird kein neuer Text erzeugt, und es ist kein neuer Text sichtbar.

## Lesart der Factory

Die Live-Protokolle zeigen die genaue Ursache (300-Sekunden-Abbruch des Servers):
1. Der erste Durchgang mit Claude Opus 4.8 dauerte rund 139 Sekunden, weil der erweiterte Denkmodus standardmäßig lief.
2. Die Zitat-Prüfung schlug irrtümlich bei normalen zitierten Begriffen aus der Quelle an (etwa `eine „Scheißshow“`, `ein „falsches Ziel“`, `ein „schlechtes Modell“`, `Das „Ich“`).
3. Dadurch starteten zwei zusätzliche Nachbesserungsrunden à rund 139 Sekunden. Nach genau 300 Sekunden brach der Server ab, bevor der Entwurf gespeichert werden konnte.

Drei gezielte Änderungen lösen das dauerhaft:
- Für moderne Anthropic-Modelle wird der Denkmodus beim Leitartikel abgeschaltet (bzw. auf niedrig begrenzt, falls das Modell ein Abschalten nicht erlaubt).
- Ein festes Zeitbudget von 220 Sekunden bricht weitere Nachbesserungsrunden rechtzeitig ab, damit ein fertiger Text immer gespeichert wird.
- Die Zitat-Prüfung meldet Artikel plus Zitat nur noch dann, wenn das Zitat tatsächlich als Satzsubjekt vor einem Verb steht oder ein ganzer Slogan ist. Normale zitierte Begriffe bleiben erlaubt.

## Warum der kurze Weg gilt

1. **Wert klar:** Behebt den kompletten Abbruch beim Klick auf das Kopf-Symbol.
2. **Kleiner abgeschlossener Schritt:** Nur eine Quelldatei und passende automatische Prüfungen.
3. **Berührt nichts anderes:** Oberfläche, Bilder, Datenablage und Standard-Leitartikel bleiben im Ergebnis unangetastet.
4. **Vollständig umkehrbar:** Kleiner, gezielter Änderungsvorschlag.
