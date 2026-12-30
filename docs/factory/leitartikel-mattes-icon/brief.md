---
station: intake
status: ready
track: quick
feature: leitartikel-mattes-icon
audience: po
issue: 62
priority: now
value_who: Redaktion von Synthszr
value_signal: Die Schaltfläche für Leitartikel-Mattes ist auf den ersten Blick durch einen größeren, stilisierten Mattes-Schrader-Kopf mit MS-Schild erkennbar
value_source: Sichtprüfung der Beitragsübersicht im Admin-Bereich
value_direction: hoch
value_baseline: Das bisherige MS-Symbol ist nur ein sehr kleiner Textrahmen ohne Wiedererkennungswert
value_target: Größeres, klares Symbol (26 × 26 Pixel) mit stilisiertem Kopf (geschwungenes Haar, runde Brille, leicht schiefes Lächeln) und kräftigem MS-Schild; vor Erstellung rot, danach orange mit Haken
value_window: 14 Tage
value_guardrail: Funktion, Farben, Sperrzustände und der Standard-Leitartikel bleiben unverändert
risk_assumption: Das vereinfachte Vektorsymbol bleibt bei 26 Pixeln in hellem und dunklem Modus gut lesbar
risk_test: Vorschau-Grafiken in Originalgröße und achtfacher Vergrößerung sichten sowie automatische Prüfung des Programmcodes
risk_stop: Falls das Symbol in der Zeile zu eng sitzt, lässt sich die Größe direkt über eine einzige Klasse anpassen
---

# MS-Symbol größer machen und stilisierten Mattes-Schrader-Kopf ergänzen

## Worte des PO

Das MS-Symbol soll etwas größer sein und den stilisierten Mattes-Schrader-Kopf zeigen.

## Lesart der Factory

Statt des winzigen Textkästchens bekommt die Schaltfläche für Leitartikel-Mattes ein eigenes, klares Vektorsymbol (`26 × 26` Pixel), orientiert am bestehenden Porträt `cc-box-mattes.png`:
- Oben der stilisierte Kopf mit charakteristisch nach hinten geschwungener Haartolle, runder Brille und trockenem Lächeln.
- Darunter ein kräftiges, gut lesbares MS-Schild.
- Das Symbol übernimmt die bestehende Farbgebung (rot vor Erstellung, orange mit kleinem Haken oben rechts danach), sodass weder Gesicht noch Schriftzug verdeckt werden.

## Warum der kurze Weg gilt

1. **Wert klar:** Deutlich bessere Erkennbarkeit und klarer Charakter in der Beitragsübersicht.
2. **Kleiner abgeschlossener Schritt:** Nur eine neue Symboldatei und die Einbindung in die Beitragsübersicht.
3. **Berührt nichts anderes:** Ablauf, Textanweisung, Daten und andere Schaltflächen bleiben unverändert.
4. **Vollständig umkehrbar:** Kleiner, gezielter Änderungsvorschlag.
