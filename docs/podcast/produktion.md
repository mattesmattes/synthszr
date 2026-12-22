# Automatische Podcast-Produktion

## Start und Freigabe

Beim ersten Veröffentlichen im Artikeleditor startet eine englische Folge mit 15 Minuten Zielzeit. Bei deaktivierter Sprachausgabe, vorhandener Folge oder laufendem Auftrag überspringt der Server die Produktion. Die Auswahl von Anbieter, Modell und Stimmen kommt aus den Studio-Einstellungen. Die separate Skriptvorschau und die Testaufnahme im Studio bleiben erhalten.

1. Der Editor sendet `autoProduce` an die geschützte Skriptroute. Die automatische Produktion reserviert in `podcast_jobs` die UUID des Beitrags als Job-ID. Studio-Jobs behalten ihre eigene UUID. Ein zweiter Start desselben Beitrags kann die Reservierung nicht überschreiben.
2. Nach Bestätigung des Auftrags schreibt der Server das Skript per `after()`. Die letzte Redaktion läuft nach der Textur und dem Zwischenspiel. Erst nach bestandener Gesamtlektüre wechselt der Job mit seinem vollständigen Text auf `pending`.
3. Der Cron in `vercel.json` ruft alle zwei Minuten `GET /api/podcast/jobs/process` mit dem bestehenden `CRON_SECRET` auf. Er berücksichtigt nur Aufträge mit `created_by = podcast-on-publish`. Das bedingte Update von `pending` auf `processing` verhindert eine doppelte Aufnahme. Skript und Audio haben jeweils ein eigenes Zeitbudget von 800 Sekunden.
4. Die Aufnahme prüft jede Zeile automatisch. Danach berechnet der Mischer die Einsätze aus den hörbaren Sprachgrenzen und zählt die MP3-Frames. Vor der Verknüpfung prüft der Worker erneut den Veröffentlichungsstatus und vorhandene Audios. Er verknüpft den Master für alle vier Sprachversionen mit einem gemeinsamen Datenbankaufruf.
5. Der bestätigte Sprechtext geht in das Episodengedächtnis. Die Zusagen für morgen lassen sich auch bei einem fehlgeschlagenen Memory-Eintrag aus den geprüften Segmenten des Vortages laden. Bei historischen, abgeschlossenen Folgen ohne Prüfprotokoll dient das Skript als Ersatz.

Es gibt keine Hörfreigabe. Ein endgültiger Fehler stoppt die betroffene Folge. Ein Fehler bei der nachgelagerten Memory-Speicherung bleibt als Warnung am fertigen Job sichtbar. Ein Testlauf ohne Beitrag aktualisiert weder die Persönlichkeit noch das Gedächtnis.

## Prüfungen

Das Outro läuft bis zum Ende der Audiodatei. Die Hüllkurven bestimmen den Einsatz unter den letzten Worten. Bei der aktuellen Musik überlappen zehn der rund 76 Sekunden mit dem Dialog. Die Planung reserviert für die restlichen 66 Sekunden Zeit. Die fertige Mischung verwendet die tatsächliche Dateilänge.

- Die Zeitplanung berücksichtigt beide Stimmen, Pausen, Regie und Musik. Für 15 Minuten gilt eine Schätztoleranz von 45 Sekunden. Nach 25 Sekunden prüft die Redaktion lange Soli, über 40 Sekunden blockiert die geschätzte Länge die Aufnahme. Eine reine Zustimmung setzt die Uhr nicht zurück.
- Die Schlussredaktion prüft die Fassung mit Zwischenspiel, Artikeln und Abschied. Sie erhält fällige Zusagen. Sie kann einmal nachbessern. Artikelreihenfolge, lesbare Dialogzeilen, neue Ziffern und das Zeitbudget werden zusätzlich im Code geprüft. Ob ein Witz funktioniert oder ein Gegenargument überzeugt, bleibt eine redaktionelle Modellentscheidung.
- Pro Zeile sind höchstens drei Sprechversuche zulässig. Nach dem ersten Fehler entfällt die zusätzliche Regie. Der letzte Realtime-Versuch verwendet eine kurze wörtliche Anweisung. Figur und Stimme bleiben gleich.
- Die Signalprüfung unterscheidet fehlende Sprache, Stille am Ende und lange technische Lücken. Ein zweiter lokaler Abgleich kann bei unklarer Erkennung das Vokabular des Skripts gewichten. Namen und sehr kurze Einwürfe bleiben mögliche Fehlerquellen.
- `podcast_jobs.segment_metadata` enthält den Solltext nach Aussprachekorrektur, das erkannte Transkript, Stimme, Dauer, Prüfhinweise, Versuche und die Position im fertigen Mix. Die tatsächliche Dauer steht in `duration_seconds`. Fehler stehen in `error_message`.

## Laufzeit

Die Spracherkennung nutzt `@huggingface/transformers` und ONNX Runtime auf der CPU des Workers. Beim ersten Einsatz lädt der Worker die Gewichte von `Xenova/whisper-base` in Quantisierung q8. Die Audiodaten bleiben für die Erkennung im Worker. Die reguläre Auslieferung über den bestehenden Audiospeicher bleibt erhalten.

Der Cache liegt standardmäßig unter `os.tmpdir()/synthszr-asr`. `PODCAST_ASR_CACHE` kann einen vorgefüllten Cache auswählen. `PODCAST_ASR_OFFLINE=1` ist ausschließlich für Umgebungen mit bereits vorhandenen Gewichten gedacht. Fehlt die Erkennung, unterbleibt die Freigabe. Der erste Modellabruf, CPU-Zeit und zusätzliche TTS-Versuche erhöhen die Laufzeit. Das Studio behält ausdrücklich gespeicherte Laufzeiten für eigene Aufnahmen.

Die lokale Integrationsprüfung verwendet eine isolierte Datenbanknachbildung und ersetzt Anbieter und Blob-Speicher. Sie führt die echte Worker-Route, die Signalprüfung, den Mixer und die Kontrolle des Memory-Schreibvorgangs aus.

```sh
pnpm exec vitest run tests/lib/podcast-production.test.ts tests/lib/podcast-automatic-production.test.ts
```
