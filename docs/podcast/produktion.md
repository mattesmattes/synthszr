# Podcast-Produktion im Studio

## Start und Ablauf

Das Veröffentlichen oder Bearbeiten eines Beitrags erzeugt weder ein Skript noch eine Aufnahme. Im [Podcast-Studio](https://www.synthszr.com/admin/audio) wählst du den Beitrag und kannst im Feld **Smalltalk** ein eigenes Thema oder einen Artikelauszug einfügen. Das Studio schlägt den Inhalt der jüngsten zulässigen `+smalltalk`-Mail der letzten 36 Stunden vor. Deine Eingabe hat Vorrang, auch wenn du den Vorschlag löschst. Für das Skript zählen die ersten 500 Zeichen.

1. **Script + Audio generieren** sendet den Auftrag unmittelbar beim Klick mit `keepalive`. Du kannst den Tab schließen. Der Server speichert Smalltalk, Beitrag, Testmodus, Sprache, Laufzeit, Anbieter und Stimmen. Die Anzeige „Auftrag gespeichert“ bestätigt den Eingang. Bei einem Verbindungsabbruch vor der Annahme prüft das Studio beim erneuten Öffnen den Serverstand. **Nur Script** bleibt eine Vorschau im aktuellen Tab. **Podcast generieren** vertont den sichtbaren Text ohne weitere Redaktion.
2. Der Entwurf und die Schlussredaktion erhalten das Smalltalk-Thema, falls angegeben. Es erhält Platz nach Begrüßung und Teaser im gewählten Zeitbudget. Nach dem Texturdurchgang und dem Zwischenspiel prüft die Schlussredaktion den Zusammenhang mit dem Thema. Der Code prüft zusätzlich, ob im markierten Einstieg beide Stimmen zu Wort kommen. Die dafür verwendeten Markierungen entfallen vor der Aufnahme.
3. `POST /api/podcast/jobs` speichert einen manuellen Auftrag vom Typ `script_audio` mit der Kennung `podcast-studio-v1`. Nach dem Speichern startet `after()` die Redaktion. Ein geschützter Minutenlauf über `/api/podcast/jobs/advance` kann einen noch wartenden Auftrag übernehmen. Sobald das geprüfte Skript vorliegt, übernimmt der nächste Lauf die Aufnahme. Beide Schritte haben je 800 Sekunden. Wartende Altaufträge, automatische Reservierungen und reine Audioaufträge sind davon ausgenommen.
4. Der Worker prüft jede Zeile automatisch, mischt die Aufnahme anhand der hörbaren Sprachgrenzen und misst die Dauer in MP3-Frames. Er verknüpft die Folge in einem gemeinsamen Datenbankaufruf mit allen vier Sprachversionen des Beitrags.
5. Der bestätigte Sprechtext geht in das Episodengedächtnis. Die Zusagen für morgen lassen sich auch bei einem fehlgeschlagenen Memory-Eintrag aus den geprüften Segmenten des Vortages laden. Bei historischen, abgeschlossenen Folgen ohne Prüfprotokoll dient das Skript als Ersatz.

Es gibt keine Hörfreigabe. Ein endgültiger Fehler stoppt die betroffene Folge. Ein Fehler bei der nachgelagerten Memory-Speicherung bleibt als Warnung am fertigen Job sichtbar. Ein Testlauf ohne Beitrag aktualisiert weder die Persönlichkeit noch das Gedächtnis.

## Fortschritt und Wiederaufnahme

Das Studio liest beim Öffnen, beim Zurückwechseln und während eines Auftrags alle 2,5 Sekunden den gespeicherten Stand über `GET /api/podcast/jobs/studio`. Es zeigt die Phasen der Redaktion, den Fortschritt der geprüften Zeilen, Mix, Speicherung und Abschluss an. Der Prozentwert gewichtet die Schritte und ist keine Prognose der Restzeit. Nach einem Verbindungsfehler bleibt die letzte Anzeige sichtbar. Beim nächsten erfolgreichen Abruf wird sie aktualisiert.

Im Browser bleibt nur die ID des erwarteten Auftrags gespeichert. Wenn er bei der Rückkehr bereits fertig ist, lädt das Studio Skript und Player. Auch auf einem anderen Gerät lässt sich das letzte Ergebnis über **Ergebnis laden** öffnen. Englische Titel und Shownotes für verknüpfte Folgen werden zusammen mit dem Episodengedächtnis auf dem Server erstellt. Die Veröffentlichung bei Podigee erfolgt separat.

Ein eindeutiger Datenbankindex lässt einen aktiven kombinierten Auftrag zu. Bedingte Updates verhindern, dass zwei Aufrufe dieselbe Phase ausführen. Dauert eine Phase länger als 15 Minuten, gibt der nächste Minutenlauf die Sperre frei und meldet einen Fehler. Liegt der Master im Abschlussschritt bereits vor, bleibt er mit einer Warnung verfügbar. Der Server wiederholt abgebrochene kostenpflichtige Arbeit nicht von selbst.

## Prüfungen

Das Outro läuft bis zum Ende der Audiodatei. Die Hüllkurven bestimmen den Einsatz unter den letzten Worten. Bei der aktuellen Musik überlappen zehn der rund 76 Sekunden mit dem Dialog. Die Planung reserviert für die restlichen 66 Sekunden Zeit. Die fertige Mischung verwendet die tatsächliche Dateilänge.

- Die Zeitplanung berücksichtigt beide Stimmen, Pausen, Regie und Musik. Für 15 Minuten gilt ein Redaktionsziel von `±45 s` (löst einen zweiten Durchgang aus) und eine Sperrgrenze von `±120 s`. Nach 25 Sekunden prüft die Redaktion lange Soli, über 40 Sekunden blockiert die geschätzte Länge die Aufnahme. Eine reine Zustimmung setzt die Uhr nicht zurück.
- Die Schlussredaktion prüft die Fassung mit Zwischenspiel, Artikeln und Abschied. Sie erhält fällige Zusagen. Sie kann einmal nachbessern. Artikelreihenfolge, lesbare Dialogzeilen, neue Ziffern und das Zeitbudget werden zusätzlich im Code geprüft. Ob ein Witz funktioniert oder ein Gegenargument überzeugt, bleibt eine redaktionelle Modellentscheidung.
- Pro Zeile sind höchstens drei Sprechversuche zulässig. Nach dem ersten Fehler entfällt die zusätzliche Regie. Der letzte Realtime-Versuch verwendet eine kurze wörtliche Anweisung. Figur und Stimme bleiben gleich.
- Die Signalprüfung unterscheidet fehlende Sprache, Stille am Ende und lange technische Lücken. Ein zweiter lokaler Abgleich kann bei unklarer Erkennung das Vokabular des Skripts gewichten. Namen und sehr kurze Einwürfe bleiben mögliche Fehlerquellen.
- `podcast_jobs.segment_metadata` enthält den Solltext nach Aussprachekorrektur, das erkannte Transkript, Stimme, Dauer, Prüfhinweise, Versuche und die Position im fertigen Mix. Die tatsächliche Dauer steht in `duration_seconds`. Fehler stehen in `error_message`.

## Laufzeit

Die Spracherkennung nutzt `@huggingface/transformers` und ONNX Runtime auf der CPU des Workers. Beim ersten Einsatz lädt der Worker die Gewichte von `Xenova/whisper-base` in Quantisierung q8. Die Audiodaten bleiben für die Erkennung im Worker. Die reguläre Auslieferung über den bestehenden Audiospeicher bleibt erhalten.

Der Cache liegt standardmäßig unter `os.tmpdir()/synthszr-asr`. `PODCAST_ASR_CACHE` kann einen vorgefüllten Cache auswählen. `PODCAST_ASR_OFFLINE=1` ist ausschließlich für Umgebungen mit bereits vorhandenen Gewichten gedacht. Fehlt die Erkennung, unterbleibt die Freigabe. Der erste Modellabruf, CPU-Zeit und zusätzliche TTS-Versuche erhöhen die Laufzeit. Das Studio behält ausdrücklich gespeicherte Laufzeiten für eigene Aufnahmen.

Die lokale Integrationsprüfung verwendet eine isolierte Datenbanknachbildung und ersetzt Anbieter und Blob-Speicher. Sie führt die echte Worker-Route, die Signalprüfung, den Mixer und die Kontrolle des Memory-Schreibvorgangs aus.

```sh
pnpm exec vitest run tests/lib/podcast-production.test.ts tests/lib/podcast-studio-production.test.ts tests/components/podcast-studio.test.ts
```
