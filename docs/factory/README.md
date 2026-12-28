<!-- factory 0.3.0 -->
# Factory-Unterlagen

Zu jeder Idee gibt es hier einen Ordner `docs/factory/<slug>/`. Die Dateien entstehen Station für Station und tragen den Inhalt; das Issue zeigt, wo eine Idee steht, der Änderungsvorschlag (Pull Request) den Stand des Codes.

## So geht's los

| Was du willst | Befehl in Claude |
|---|---|
| Eine Idee einbringen oder fortsetzen | `/factory:feature` |
| Eine kleine Änderung, bei der alle vier Fragen des kurzen Wegs sicher mit Ja beantwortet sind | `/factory:quick` |
| Eine Entscheidung festhalten | `/factory:approve` |
| Sehen, was bei dir liegt | `/factory:status` |

Ideen gehen auch direkt in GitHub: Issue mit der Vorlage „Idee“.

## Ablauf

| Phase für den PO | Stationen | Wer entscheidet |
|---|---|---|
| Klären | Intake, Konzept | PO: Priorität (Jetzt, Als Nächstes, Später, Nie) und Übergabe |
| Bauen | Spec, Plan, Build, Verify, Review | technischer Mensch: Plan; gibt es keinen, der PO über eine Zusammenfassung in seiner Sprache |
| Übernehmen | Release | PO: Übernehmen, Zurück mit Anmerkung oder Nein; in den Hauptstand übernimmt ein Mensch mit Merge-Recht |
| Wirkung | Learn | PO: Hat gewirkt, Hat nicht gewirkt oder Weiß ich nicht |

Der kurze Weg (Quick) gilt nur bei vier sicheren Ja: Der Wert ist klar, die Änderung ist ein kleiner abgeschlossener Schritt, sie berührt nichts anderes, und sie lässt sich vollständig zurücknehmen. Er überspringt Konzept, Spec und Plan; Review und Übernehmen bleiben.

## Dateien pro Feature

| Datei | Station | Inhalt | Ganzer Weg | Kurzer Weg |
|---|---|---|---|---|
| `brief.md` | Intake | Worte des PO, Lesart der Factory, Funde, Wert-Signal, riskanteste Annahme, Weg mit Begründung | ja | ja |
| `concept.md` | Konzept | Problem, Zielgruppe, Scope, Nicht-Ziele, Abläufe, Risiken, Übergabe | ja | nein |
| `spec.md` | Spec | Akzeptanzkriterien AC-1 bis AC-n, Datenmodell, Schnittstellen, Threat Sketch, Messung des Wert-Signals | ja | nein |
| `plan.md` | Plan | kleine Tasks mit Prüfbefehl, riskanteste Annahme zuerst, Zusammenfassung für den PO | ja | nein |
| `evidence.md` | Verify | beobachtete Läufe (schreibt der completion-gate), CI, Videos, Vorschau, nicht Verifiziertes | ja | ja |
| `review.md` | Review | Findings von Code- und Security-Review, `open_high_findings` | ja | ja |
| `learnings.md` | Learn | Messwert, Urteil des PO, Erkenntnisse | ja | nein |
| `log.md` | alle | jeder Fund, jede Frage, jede Antwort und jede Entscheidung | ja | ja |

## Kopfdaten

Jede Datei beginnt mit Frontmatter zwischen zwei `---`-Zeilen, eine Angabe pro Zeile (`key: value`).

| Feld | Werte | Wo |
|---|---|---|
| `station` | intake, concept, spec, plan, verify, review, learn | alle; `log.md` trägt `intake` |
| `status` | draft, ready, approved | alle; `approved` nur bei concept und plan, gesetzt von `/factory:approve` |
| `track` | full, quick | alle |
| `feature` | Slug | alle |
| `audience` | po, tech | Texte an den PO tragen `po` und kommen ohne Begriffe aus `.github/scripts/plain-words.txt` aus |
| `issue` | Issue-Nummer | Pflicht in `brief.md` |
| `priority` | now, next, later, never | Pflicht in `brief.md`, gesetzt von `/factory:approve` |
| `value_who`, `value_signal`, `value_source`, `value_direction`, `value_baseline`, `value_target`, `value_window`, `value_guardrail` | Text; `value_window` als „<Zahl> Tage“ | Pflicht in `brief.md`; ändern darf sie nur die Station Konzept |
| `risk_assumption`, `risk_test`, `risk_stop` | Text | Pflicht in `brief.md` |
| `open_high_findings` | Zahl | Pflicht in `review.md` |

Akzeptanzkriterien stehen in `spec.md` als Zeilen `- AC-<n>: …`. Jeder Test nennt die ID in seinem Namen, zum Beispiel `test("AC-1: …")`; die CI prüft, dass jede ID in mindestens einem Test vorkommt.

## log.md

Eine Tabellenzeile pro Eintrag: Datum, Person mit Rolle, Art (Fund, Frage, Antwort, Entscheidung), Inhalt, Ergebnis. Entscheidungen tragen im Ergebnis „wie empfohlen“, „geändert“ oder „abgelehnt“. Eine Frage, die im Log beantwortet ist, wird nicht noch einmal gestellt.

## Labels

| Label | Bedeutung | Gesetzt von |
|---|---|---|
| `factory:full`, `factory:quick` | Weg des Features | Factory beim Intake |
| `prio:now`, `prio:next`, `prio:later` | Priorität | Mensch |
| `factory:concept-ok` | Konzept übergeben | Mensch |
| `factory:plan-ok` | Plan freigegeben | Mensch |
| `factory:go` | Hintergrund-Agent darf starten (Stufe A3) | Mensch mit Schreibrecht |
| `factory:declined` | Nein, mit Grund und Anlass zur Wiedervorlage | Mensch |
| `factory:learned` | Wirkung beurteilt | Mensch |

Entscheidungs-Labels zählen nur, wenn laut Issue-Verlauf ein Mensch sie gesetzt hat.

## Stufe A4

Nur in privaten Projekten (`ownership: privat`, `tier: intern`) und in internen OH-SO-Prototypen mit Beispieldaten, deren Deployments nur das Team nach einem Login erreicht (`ownership: oh-so`, `tier: intern`, `deploy_access: team`; ADR-0012). Für sie ruft die Factory nach jedem Deployment und vor jeder Übernahme jede Adresse aus `FACTORY_ACCESS_URLS` ohne Login auf; antwortet eine ohne Login, gilt A2. Dort arbeitet die Factory Spike-First: `brief.md` hält in wenigen Zeilen fest, was geklärt, angenommen und unbekannt ist; ein `concept.md` und die Freigaben von Konzept, Plan und Übernehmen entfallen. Gemergt wird nur über den Workflow `auto-merge`, die Repo-Variable `FACTORY_STOP=true` hält alles an.
