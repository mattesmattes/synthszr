---
station: intake
status: ready
track: quick
feature: leitartikel-mattes-deslop
audience: po
issue: 61
priority: now
value_who: Redaktion und Leserinnen und Leser von Synthszr
value_signal: Leitartikel-Mattes liest sich schärfer und menschlicher, ohne typische Füllwörter wie „ehrlich“ und ohne Zitate als Hauptwörter oder Satzsubjekte
value_source: Automatisierte Stilprüfungen sowie redaktionelle Sichtprüfung erzeugter Leitartikel-Mattes-Entwürfe
value_direction: hoch
value_baseline: In erzeugten Leitartikel-Mattes-Texten tauchen noch typische Sprachmodell-Wörter (etwa „ehrlich“) sowie Konstrukte wie „das ‚Wir prüfen das‘ reicht nicht“ oder „‚Mehr Effizienz‘ heißt…“ auf
value_target: Strengere Textanweisung und automatische Nachbesserungsprüfung fangen diese Wörter und Zitat-Konstrukte zuverlässig ab und erzwingen aktive Sätze mit echten Akteuren
value_window: 14 Tage
value_guardrail: Der Standard-Leitartikel, reguläre Zitate mit Sprecherangabe, Bindestrich-Zusammensetzungen und Mediennamen bleiben unberührt
risk_assumption: Die automatische Erkennung für substantivierte Zitate und Zitate als Subjekt unterscheidet verbotene Konstrukte sauber von echten Redezitaten und Mediennamen
risk_test: Automatisierte Prüfungen mit verbotenen und erlaubten Beispielsätzen sowie Kontrolle des bisherigen Standard-Leitartikels
risk_stop: Falls ein berechtigtes Zitat irrtümlich gemeldet wird, wird die Ausnahmeregelliste gezielt ergänzt
---

# Leitartikel-Mattes weiter entschlacken: Füllwörter und Zitat-Subjekte verbieten

## Worte des PO

Leitartikel-Mattes soll noch weiter von typischem Sprachmodell-Ton befreit werden. Es tauchen noch Wörter wie „ehrlich“ sowie Zitate auf, die grammatisch als Hauptwort oder als Subjekt im Satz stehen. Solche Konstrukte sollen verschwinden.

## Lesart der Factory

1. Die Textanweisung für Leitartikel-Mattes enthielt selbst noch Auslöserwörter wie „ehrliche“ und „überraschenderweise“ als positive Hinweise. Diese werden entfernt.
2. Neu verboten und konkret mit Negativ- und Positivbeispielen beschrieben:
   - Zitate als Hauptwort (etwa „das ‚Wir prüfen das‘ reicht nicht“) oder als Subjekt am Satzanfang (etwa „‚Wir sind anders‘ hält keine sechs Monate“). Stattdessen handeln echte Menschen, Unternehmen oder Produkte mit aktiven Verben.
   - Typische Haltungs- und Füllwörter („ehrlich“, „ehrlicherweise“, „offen gesagt“, „mal im Ernst“, „tatsächlich“, „buchstäblich“, „letztendlich“, „ironischerweise“, „überraschenderweise“ und ähnliche), aufgeblasene Werbewörter („Paradigmenwechsel“, „Meilenstein“, „wegweisend“, „nahtlos“), Ankündigungsfloskeln („Fakt ist“, „Die Wahrheit ist“, „Es bleibt abzuwarten“) sowie belehrende „Wer …“-Satzschlüsse.
3. Die automatische Qualitätsprüfung erkennt diese Verstöße jetzt ausdrücklich bei Leitartikel-Mattes und stößt bei Bedarf automatisch die Nachbesserung an. Normale Redezitate mit Sprecherangabe, Zusammensetzungen mit Bindestrich und bekannte Mediennamen bleiben erlaubt.

## Warum der kurze Weg gilt

1. **Wert klar:** Beseitigt genau die störenden KI-Muster, die beim ersten echten Durchlauf aufgefallen sind.
2. **Kleiner abgeschlossener Schritt:** Nur die Leitartikel-Textanweisung, die automatische Nachprüfung und passende Prüffälle.
3. **Berührt nichts anderes:** Standard-Leitartikel, Oberfläche, Bilder und Datenbank bleiben unangetastet.
4. **Vollständig umkehrbar:** Kleiner, gezielter Änderungsvorschlag.
