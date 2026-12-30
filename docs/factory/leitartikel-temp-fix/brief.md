---
station: intake
status: ready
track: quick
feature: leitartikel-temp-fix
audience: po
issue: 60
priority: now
value_who: Redaktion von Synthszr
value_signal: Leitartikel-Mattes und Leitartikel laufen mit modernen Anthropic-Modellen (etwa Claude Opus 4.8) fehlerfrei durch
value_source: Erfolgreicher Durchlauf über das MS-Symbol in der Beitragsübersicht ohne 400-Fehlermeldung
value_direction: hoch
value_baseline: Bei modernen Anthropic-Modellen bricht der Aufruf sofort mit dem Hinweis ab, dass der Temperaturwert für dieses Modell nicht mehr unterstützt wird
value_target: Der Temperaturwert wird nur noch an Modelle übergeben, die ihn ausdrücklich akzeptieren
value_window: 14 Tage
value_guardrail: Ältere Modelle, die den Temperaturwert noch annehmen, erhalten ihn weiterhin unverändert; Google-Modelle bleiben unverändert
risk_assumption: Die zentrale Fähigkeitsprüfung des Projekts entscheidet für alle Anthropic-Modelle zuverlässig, ob der Temperaturwert weggelassen werden muss
risk_test: Automatisierte Prüfung für Claude Opus 4.8, Claude Opus 5 und Claude Sonnet 4.6 sowie anschließender Test im Admin-Bereich
risk_stop: Falls ein anderes Modell einen abweichenden Parameter ablehnt, wird es in der zentralen Fähigkeitsliste ergänzt
---

# Temperatur-Parameter für moderne Anthropic-Modelle weglassen

## Worte des PO

Ein Bildschirmfoto zeigt den Fehler `400 {"type":"error","error":{"type":"invalid_request_error","message":"\`temperature\` is deprecated for this model."}}` beim Aufruf von Leitartikel-Mattes.

## Lesart der Factory

Der neue Ablauf Leitartikel-Mattes nutzt standardmäßig Claude Opus 4.8 und übergab dabei bedingungslos einen Temperaturwert an Anthropic. Neuere Anthropic-Modelle ab Opus 4.7 weisen diesen Parameter grundsätzlich ab. Das Projekt besitzt bereits eine zentrale Fähigkeitsprüfung für genau diesen Fall; diese wird nun auch beim Leitartikel-Aufruf genutzt.

## Warum der kurze Weg gilt

1. **Wert klar:** Behebt den sofortigen Abbruch bei Leitartikel-Mattes und Leitartikel mit modernen Anthropic-Modellen.
2. **Kleiner abgeschlossener Schritt:** Nur eine Quelldatei und eine automatische Prüfung.
3. **Berührt nichts anderes:** Textanweisung, Oberfläche, Bilder und Datenbank bleiben unverändert.
4. **Vollständig umkehrbar:** Kleiner, gezielter Änderungsvorschlag.
