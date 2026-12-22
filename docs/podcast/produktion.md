# Podcast-Produktion im Studio

## Start und Ablauf

Das Veröffentlichen oder Bearbeiten eines Beitrags erzeugt weder ein Skript noch eine Aufnahme. Im [Podcast-Studio](https://www.synthszr.com/admin/audio) wählst du den Beitrag und kannst im Feld **Smalltalk** ein eigenes Thema oder einen Artikelauszug einfügen. Das Studio schlägt den Inhalt der jüngsten zulässigen `+smalltalk`-Mail der letzten 36 Stunden vor. Deine Eingabe hat Vorrang, auch wenn du den Vorschlag löschst. Für das Skript zählen die ersten 500 Zeichen.

1. **Script + Audio generieren** startet die gesamte Produktion. **Nur Script** führt dieselbe Redaktion ohne Aufnahme aus. Für die Vertonung eines eigenen oder nachträglich bearbeiteten Skripts übernimmt das Studio den sichtbaren Text ohne weitere redaktionelle Änderungen.
2. Der Entwurf und die Schlussredaktion erhalten das Smalltalk-Thema, falls angegeben. Es erhält Platz nach Begrüßung und Teaser im gewählten Zeitbudget. Nach dem Texturdurchgang und dem Zwischenspiel prüft die Schlussredaktion den Zusammenhang mit dem Thema. Der Code prüft zusätzlich, ob im markierten Einstieg beide Stimmen zu Wort kommen. Die dafür verwendeten Markierungen entfallen vor der Aufnahme.
3. Das Studio übergibt das geprüfte Skript an `POST /api/podcast/jobs` und startet genau diesen Auftrag per `POST /api/podcast/jobs/process` mit der erhaltenen Job-ID. Lass den Tab bis zum Beginn der Audioerzeugung geöffnet. Das bedingte Update von `pending` auf `processing` verhindert eine doppelte Aufnahme desselben Auftrags. Skript und Audio haben jeweils bis zu 800 Sekunden Zeit. Es gibt keinen Aufnahme-Cron. Alte Aufrufe mit `autoProduce` und frühere automatische Reservierungen werden abgewiesen.
4. Der Worker prüft jede Zeile automatisch, mischt die Aufnahme anhand der hörbaren Sprachgrenzen und misst die Dauer in MP3-Frames. Er verknüpft die Folge in einem gemeinsamen Datenbankaufruf mit allen vier Sprachversionen des Beitrags.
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
pnpm exec vitest run tests/lib/podcast-production.test.ts tests/lib/podcast-studio-production.test.ts
```
