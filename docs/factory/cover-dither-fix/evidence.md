---
station: verify
status: ready
track: quick
feature: cover-dither-fix
audience: tech
---

# Evidence: cover-dither-fix

## Forensische Ursache (2026-12-30)

- Rohdatei `b234372d-96f2-42c3-a7fb-d8883f3b7ad2-cover-desktop.png`: `1408×768`, 1-Bit-Colormap-PNG, `112.955` Bytes — makellos, ohne Streifen.
- Screenshot von Mattes: `1620×883` physische Pixel (`1,15×` von `1408×768`). Messung ergab exakt **205 duplizierte Spalten** und **112 duplizierte Zeilen** durch `.dithered-cover { image-rendering: pixelated; }`.
- Live-Probe `/_next/image?w=750&q=80`: lieferte verlustbehaftetes `image/avif` (`750×409`, `91.315` Bytes) statt des 1-Bit-PNGs.
- Artikel-Thumbnails waren unbetroffen, weil `ArticleThumbnailPortal` `unoptimized` und `Math.round(604 / devicePixelRatio)` nutzt.

## Verifikation (2026-12-30)

- `npx vitest run tests/lib/cover-dither-rendering.test.ts tests/api/newsletter-cover-image.test.ts`: **2/2 Testdateien, 4/4 Tests bestanden** (`cover-dither-rendering`: 3, `newsletter-cover-image`: 1)
- `npm run typecheck` (`tsc --noEmit`): **Exit Code 0**
