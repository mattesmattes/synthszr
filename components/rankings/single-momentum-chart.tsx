'use client'

import { useState } from 'react'
import { useTranslation } from '@/lib/i18n/context'
import { RangePills } from '@/components/range-pills'

const RANGES = [90, 30, 7]

function fmtShort(t: number): string {
  try { return new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) } catch { return '' }
}

export function SingleMomentumChart({ points, height = 110 }: { points: Array<{ t: number; value: number }>; height?: number }) {
  const [days, setDays] = useState(90)
  const t = useTranslation()
  if (!points || points.length < 2) return null

  const maxT = Math.max(...points.map((p) => p.t))
  const cutoff = maxT - days * 86_400_000
  const pts = points.filter((p) => p.t >= cutoff)
  if (pts.length < 2) return null

  const W = 600, H = height, pad = 4
  const minT = Math.min(...pts.map((p) => p.t))
  const max = Math.max(...pts.map((p) => p.value), 0.0001)
  const x = (t: number) => pad + ((t - minT) / (maxT - minT || 1)) * (W - 2 * pad)
  const y = (v: number) => pad + (1 - v / max) * (H - 2 * pad)
  const line = pts.map((p) => `${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const area = `${x(minT).toFixed(1)},${(H - pad).toFixed(1)} ${line} ${x(maxT).toFixed(1)},${(H - pad).toFixed(1)}`

  return (
    <div>
      <div className="flex justify-between items-center mb-1">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">{t('rankings.momentum_history')}</span>
        <RangePills
          options={RANGES.map((d) => ({ value: d, label: `${d} ${t('rankings.days')}` }))}
          value={days}
          onChange={setDays}
        />
      </div>
      {/* stroke="currentColor" statt "#000": die Verlaufslinie war eine schwarze
          Linie auf schwarzem Grund und im Dunkelmodus schlicht weg. CSS-Variablen
          helfen hier nicht — var() wird in SVG-PRAESENTATIONSATTRIBUTEN nicht
          aufgeloest, nur in echten CSS-Eigenschaften. currentColor dagegen ist
          SVG-eigen und nimmt die Textfarbe, die text-foreground am <svg> setzt. */}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full text-foreground" style={{ height: H }} preserveAspectRatio="none" role="img" aria-label="Momentum-Verlauf">
        <polygon points={area} fill="#CCFF00" opacity={0.4} />
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[10px] text-muted-foreground/70 mt-1">
        <span>{fmtShort(cutoff)}</span>
        <span>{fmtShort(maxT)}</span>
      </div>
    </div>
  )
}
