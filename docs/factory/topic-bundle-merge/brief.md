---
station: intake
status: ready
track: quick
feature: topic-bundle-merge
audience: po
issue: 57
priority: now
value_who: Redaktion und Leserinnen von Synthszr
value_signal: Alle zum selben Tagesthema markierten Quellen erscheinen gemeinsam in genau einem Artikelabschnitt
value_source: Tägliche Prüfung der Entwürfe in der Redaktionsübersicht
value_direction: hoch
value_baseline: Bei Ausfall der Ähnlichkeitsprüfung werden von Hand markierte Quellen zu „Thema des Tages“ neben der passenden Techmeme-Geschichte als zweiter Abschnitt ausgegeben
value_target: Genau ein gemeinsamer Abschnitt bei einer aktiven Geschichte sowie zuverlässige Zuordnung per Schlüsselwörtern bei mehreren Geschichten
value_window: 14 Tage
value_guardrail: Verschiedene Techmeme-Geschichten bleiben weiterhin getrennte Abschnitte; Nachlese, Aufmacher, Tiefenanalyse und Langtext bündeln wie bisher alle markierten Einträge
risk_assumption: Eine eindeutige Zuordnung bei nur einer Geschichte und ein Wortvergleich bei mehreren Geschichten vermeiden doppelte Abschnitte ohne Fremdzusammenführungen
risk_test: Automatisierte Prüfung mit dem heutigen Beispiel (Google-Modell-Diebstahl) sowie Sichtkontrolle der nächsten Entwürfe
risk_stop: Sobald zwei inhaltlich fremde Meldungen fälschlich vereint werden, wird die Zuordnungsschwelle im Wortvergleich angehoben oder die Änderung zurückgenommen
---

# Thema-des-Tages-Bündelung auch bei Störung der Ähnlichkeitsprüfung

## Worte des PO

Wenn in der Übersicht die Markierung „Nachlese“ oder „Thema des Tages“ vergeben wird, sollen alle entsprechend markierten Meldungen zu einem gemeinsamen Artikelabschnitt zusammengefasst werden — nicht auf zwei getrennte Abschnitte aufgeteilt (wie beim heutigen Google-Fall mit einer Newsletter-Quelle und drei Techmeme-Quellen).

## Lesart der Factory

Für „Nachlese“, „Cover Story“, „Deep Dive“ und „Long Read“ werden bereits alle markierten Einträge bedingungslos in genau einem Abschnitt zusammengefasst. Nur bei „Thema des Tages“ werden unterschiedliche Techmeme-Geschichten absichtlich getrennt gehalten, damit der Nachtlauf bis zu fünf Themen nicht verschmilzt. Eine von Hand markierte Newsletter-Quelle ohne Techmeme-Zuordnung sollte per Ähnlichkeitsprüfung angehängt werden; fiel dieser Dienst aus, blieb sie fälschlich als zweiter Abschnitt stehen.

Abhilfe in drei Stufen:
1. Gibt es zu „Thema des Tages“ genau eine aktive Techmeme-Geschichte, wird jede von Hand markierte Quelle sofort und ohne externen Dienst dieser Geschichte zugeordnet.
2. Gibt es zwei oder mehr Geschichten, prüft weiterhin zuerst die Ähnlichkeitsprüfung.
3. Fällt dieser Dienst aus oder liefert leere Werte, greift ein einfacher Wortvergleich nach gemeinsamen Schlüsselbegriffen — fremde Themen bleiben unverändert getrennt.

## Warum der kurze Weg gilt

1. **Wert klar:** Verhindert doppelte Abschnitte zum selben Tagesthema.
2. **Kleiner abgeschlossener Schritt:** Nur die Zuordnungslogik und ihre automatischen Prüfungen.
3. **Berührt nichts anderes:** Keine Änderung an Datenbank, Benutzeroberfläche oder anderen Markierungen.
4. **Vollständig umkehrbar:** Einzelner Änderungsvorschlag, jederzeit rücknehmbar.
