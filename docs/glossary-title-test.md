# Lexikontitel im Vergleich ab 28. Dezember 2026

Die Zuordnung in [title-pairs.json](../lib/glossary/title-pairs.json) gilt pro Sprache und URL. Links steht das aktuelle Muster als Kontrolle, rechts das frühere Muster. Die rechte Spalte bekommt den früheren HTML-Titel. Unbeteiligte und neue URLs bleiben beim aktuellen Muster. Open Graph, Twitter, Beschreibung, URL, hreflang und Canonical bleiben in beiden Gruppen gleich.

| Sprache | Paare | Kontrolle | Früheres Muster |
| --- | ---: | --- | --- |
| Deutsch | 71 | Was ist Begriff? Definition & Praxis | Begriff — einfach erklärt |
| Englisch | 92 | What is Term? Definition & Examples | Term — explained |

Bei langen Namen nutzt die Kontrolle weiterhin das längenabhängige Format. Die vollständigen Titel einschließlich Marke stehen in [title-experiment.ts](../lib/glossary/title-experiment.ts).

## Auswahl

Grundlage sind in der Sitemap geführte Lexikonseiten mit mindestens 50 Impressionen sowohl am 7.–11. als auch am 14.–18.12.2026. Das Verhältnis der Impressionen lag bei höchstens 3 zu 1, der Abstand der Positionen bei höchstens 3. Für den 21.–25.12. mussten die Impressionen zwischen dem 0,18- und 3-Fachen der Vorwoche liegen. Vier stark schwankende Begriffe aus der Diagnose waren ausgeschlossen. Die Auswahl ist breiter als die kleine Stichprobe der ursprünglichen Ursachenanalyse.

Die Seiten wurden je Sprache innerhalb von Themengebieten nach Impressionen, Klickrate, Klicks und Position gepaart. Überzählige Seiten ohne Partner blieben außen vor. Die Zuordnung wurde vor dem Start je Paar zufällig vertauscht und unter mehreren Zuteilungen auf ähnliche Ausgangswerte der Gruppen abgestimmt. Die Datei bleibt während des Tests unverändert. Sie enthält nur öffentliche Slugs.

## Auswertung

1. In der [deutschen](https://search.google.com/search-console/performance/search-analytics?resource_id=https%3A%2F%2Fwww.synthszr.com%2F&page=*%2Fde%2Fglossary%2F) beziehungsweise [englischen](https://search.google.com/search-console/performance/search-analytics?resource_id=https%3A%2F%2Fwww.synthszr.com%2F&page=*%2Fen%2Fglossary%2F) Search Console je Sprache beide Gruppen zusammen exportieren. Anhand von URL-Prüfungen in beiden Gruppen den erneuten Google-Crawl kontrollieren. Die Startphase nach dem Deployment separat behandeln.
2. Mindestens vier volle Wochen nach erneutem Crawl betrachten. In Google einen Zeitvergleich mit dem späteren Zeitraum als erster Auswahl und dem früheren als Vergleich einrichten. Für die Basis möglichst denselben Wochentagsmix unter der seit 13.12. aktiven Vorlage verwenden. Den Einfluss der Feiertage und möglicher Updates ausweisen. Mit Klicks, Impressionen, CTR und Position als CSV exportieren.
3. Das lokale Skript liest die ZIP oder die Datei Pages.csv bzw. Seiten.csv. Die Daten bleiben lokal.

```sh
python3 scripts/glossary-title-test.py de /pfad/de.zip
python3 scripts/glossary-title-test.py en /pfad/en.zip
```

Das Skript vergleicht nur Paare, deren beide Seiten in beiden Zeiträumen Impressionen haben. Bei Ausfällen die Abdeckung und ausgeschlossene URLs prüfen. Die CTR wird aus den Summen bestimmt und die Position nach Impressionen gewichtet. Eine positive Differenz der CTR-Änderungen spricht für das frühere Muster. Einzelne Ausreißer, Positionsänderungen, Geräte und Suchanfragen separat prüfen. Bei wenigen Klicks den Test verlängern. Es gibt keinen automatischen Wechsel der Titel anhand von Zwischenständen.
