---
station: review
status: ready
track: quick
feature: cover-dither-fix
audience: tech
open_high_findings: 0
---

# Review: cover-dither-fix

## Code- & Security-Prüfung

- `app/globals.css`: `.dithered-cover` auf `image-rendering: auto;` umgestellt, redundante `@media (max-width: 500px)`-Regel entfernt.
- `components/featured-article.tsx` & `app/[lang]/posts/[slug]/page.tsx`: `unoptimized: true` für `desktopCover` und `mobileCover`, `mobileCover` `height: 792` passend zur realen 16:9-Datei, `<source>` nutzt `desktopCover.props.srcSet ?? desktopCover.props.src` (wichtig, da `unoptimized: true` `srcSet` auf `undefined` setzt), `ReactDOM.preload` übergibt `imageSrcSet`/`imageSizes` nur wenn vorhanden.
- Keine neuen Endpunkte, Secrets, SQL-Queries oder Dependencies.
- `open_high_findings: 0`.
