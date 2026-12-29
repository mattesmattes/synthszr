---
station: verify
status: draft
audience: tech
track: quick
feature: wrapped-newsletter
---

# Evidenz

Alle Läufe am 2026-12-29 auf dem Arbeitsstand über `ca2492cf`, noch ohne Commit.

## Testläufe

| Lauf | Ergebnis |
|---|---|
| `vitest run tests/lib/wrapped-newsletter.test.ts` vor der Umsetzung | rot, 7 von 7, `expected 'redaktion' to be 'newsletter'` |
| dieselbe Datei nach der Umsetzung | grün, 7 von 7 |
| Gegenprobe: Überschrift auf der Seite geändert | rot, „zeigt dieselben Texte“ |
| Gegenprobe: `ref` aus der Anfrage entfernt | rot, „schickt dieselbe Anfrage“ |
| Nach dem Review: Links und Freigabe des Knopfs | erst rot (2 von 11), dann grün (11 von 11) |
| `pnpm test` mit den Platzhaltern der CI | grün, 2.939 bestanden, 3 übersprungen |

Ohne `ANTHROPIC_API_KEY` scheitern 26 Glossar-Tests („ANTHROPIC_API_KEY fehlt“). Das betrifft jeden frischen Arbeitsstand; die CI setzt `test-key-not-used`.

## Weitere Prüfungen des Profils

| Befehl | Ergebnis |
|---|---|
| `npx tsc --noEmit` | grün |
| `npx eslint tests/lib/wrapped-newsletter.test.ts` | grün; `public/` ist in der ESLint-Konfiguration ausgenommen |
| `pnpm run build` mit Platzhaltern wie in der CI | grün, vor den Korrekturen aus dem Review |
| `next start`, `/wrapped` | 200, Bereich im HTML, `connect-src 'self'` erlaubt den Aufruf |

## Im Browser, Schnittstelle immer ersetzt

| Engine | Breiten | Geprüft |
|---|---|---|
| Chromium | 1440 und 375 px | Laden, Erfolg, Fehler, Sprachwechsel, kein Querscroll, Musikschalter frei |
| System-WebKit | 1440 und 390 px | Laden, Erfolg, gleiche Kartenhöhe in allen Zuständen, kein Querscroll |

## Nicht verifiziert

- Echte Anmeldung gegen die Produktion (bewusst nicht ausgelöst)
- Echtes iPhone und die Safari-App
- CI und Vorschau, es gibt noch keinen Pull Request

## Beobachtete Läufe, Stand ca2492cf

- Zeit unbekannt: `cd /private/tmp/claude-501/s/558612427336/scratchpad; W=/Users/mattes/dev/synthszr/.worktrees/wrapped; T=$W/public/wrapp` grün
- 2026-12-23T09:24:29.658Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped; (npx tsc --noEmit 2>&1 | tail -5; echo tsc fertig) & (SUPABASE_SERVICE` grün
- Zeit unbekannt: `cd /private/tmp/claude-501/s/558612427336/scratchpad/web; cat > naht_web.mjs <<'E'
import {createRequire} from 'module';` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped; python3 - <<'E'
p='tests/lib/wrapped-route.test.ts'; s=open(p).read()
` grün
- 2026-12-23T11:11:05.488Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped; mkdir -p .klein; python3 - <<'E'
import json
S='/private/tmp/claude-50` grün
- 2026-12-23T11:30:56.726Z: `cd /private/tmp/claude-501/s/558612427336/scratchpad; (cd web; for w in 1440 582 400; do timeout 60 node naht_web.mjs $w` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped; mkdir -p .schrift; python3 - <<'E'
import json
S='/private/tmp/claude-` grün
- Zeit unbekannt: `L=/private/tmp/claude-501/s/558612427336/scratchpad/li; cat > $L/shot.mjs <<'E'
import {createRequire} from 'module'; im` grün
- 2026-12-28T08:19:01.898Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped && SUPABASE_SERVICE_ROLE_KEY= timeout 90 npx vitest run tests/lib/wrapp` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped && cp /private/tmp/claude-501/s/558612427336/scratchpad/neu/bild/og_neu` grün
- 2026-12-28T08:21:19.268Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped; SUPABASE_SERVICE_ROLE_KEY= timeout 60 npx vitest run tests/lib/wrapped` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/ux && (time pnpm install --frozen-lockfile --prefer-offline --ignore-scripts 2>` grün
- Zeit unbekannt: `cat > tests/components/reader-microinteractions.test.ts <<'E'
import { createElement } from 'react'
import { renderToSta` grün
- Zeit unbekannt: `SUPABASE_SERVICE_ROLE_KEY= CRON_SECRET= pnpm exec vitest run 2>&1 | tail -40` grün
- Zeit unbekannt: `grep -E "FAIL|Error:" /private/tmp/claude-501/-Users-mattes-dev-synthszr/5658ddb1-f0a2-45a0-946b-8bd322254b26/tasks/bg4z` grün
- Zeit unbekannt: `B=/private/tmp/claude-501/s/163765852023/scratchpad/base; git worktree add --detach "$B" origin/main >/dev/null 2>&1; ln` grün
- 2026-12-28T10:29:09.893Z: `(pnpm exec tsc --noEmit > /private/tmp/claude-501/s/163765852023/scratchpad/tsc.txt 2>&1; echo "tsc $?" ) &
(pnpm exec e` grün
- 2026-12-28T10:30:14.864Z: `python3 - <<'E'
p='tests/components/reader-microinteractions.test.ts'; s=open(p).read()
for a,b in [
("createElement(Syn` grün
- Zeit unbekannt: `git fetch -q origin main; echo "Zweig: $(git branch --show-current)"; echo "neu auf main:"; git log --oneline HEAD..orig` grün
- Zeit unbekannt: `pnpm exec tsc --noEmit; echo "tsc $?"; pnpm exec eslint --quiet components/search-overlay.tsx components/home-search.tsx` grün
- Zeit unbekannt: `SUPABASE_SERVICE_ROLE_KEY= CRON_SECRET= pnpm exec vitest run 2>&1 | grep -E "^ *(FAIL|×)|Test Files|Tests " | sort -u | ` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/ux && O=/private/tmp/claude-501/s/163765852023/scratchpad; for i in 1 2 3; do (` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr && git show origin/main:lib/security/csp.mjs | sed -n 1,80p; echo "== vitest"; git show or` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr && git worktree add .worktrees/wrapped-newsletter -b quick/wrapped-newsletter origin/main ` grün
- Zeit unbekannt: `: > public/wrapped/newsletter.js; SUPABASE_SERVICE_ROLE_KEY= CRON_SECRET= npx vitest run tests/lib/wrapped-newsletter.te` grün
- Zeit unbekannt: `python3 - <<'EOF'
import pathlib
p = pathlib.Path('public/wrapped/index.html'); s = p.read_text()
dock = '<div class="sw` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter; S=/private/tmp/claude-501/s/163765852023/scratchpad
python3` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter; S=/private/tmp/claude-501/s/163765852023/scratchpad
grep -E` grün
- 2026-12-29T08:08:14.722Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter; S=/private/tmp/claude-501/s/163765852023/scratchpad
grep -h` grün
- 2026-12-29T08:08:22.443Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter; S=/private/tmp/claude-501/s/163765852023/scratchpad
sed -n ` grün
- 2026-12-29T08:10:35.095Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter
python3 - <<'EOF'
p='tests/lib/wrapped-newsletter.test.ts'; ` grün
- 2026-12-29T08:11:13.665Z: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter; S=/private/tmp/claude-501/s/163765852023/scratchpad
export ` grün
- Zeit unbekannt: `cd /Users/mattes/dev/synthszr/.worktrees/wrapped-newsletter; D=docs/factory/wrapped-newsletter
python3 - <<'EOF'
p='docs` grün
