---
station: intake
status: ready
track: quick
feature: cover-dither-fix
audience: tech
---

# Log: cover-dither-fix

| Datum | Person / Rolle | Art | Inhalt | Ergebnis |
|---|---|---|---|---|
| 2026-12-30 | Mattes (PO) | Fund | Sichtbarer Dithering-/Streifenfehler im großen Website-Cover; Thumbnails und Newsletter sind sauber | Auftrag erteilt |
| 2026-12-30 | Factory | Fund | 205 duplizierte Spalten / 112 Zeilen durch `image-rendering: pixelated` bei `1,15×`-Skalierung; zusätzlich `/_next/image` AVIF-Re-Encoding bei `w=750` | bestätigt |
| 2026-12-30 | Factory | Entscheidung | `.dithered-cover` auf `image-rendering: auto`, `unoptimized: true` auf Desktop- und Mobile-Cover samt `<source>`-Fallback auf `.src` | wie empfohlen |
