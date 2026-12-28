'use client'

import { useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  devices, key, kinds, locales, searchDay, shift, summarize,
  type Day, type Deployment,
} from '@/lib/seo/monitor/metrics'

const labels = { clicks: 'Klicks', impressions: 'Impressionen', ctr: 'Klickrate', position: 'Ø Position' }
type Measure = keyof typeof labels
const changes: Record<string, string> = {
  '9e5cd8ee': 'Titeltests und Firmen-Weiterleitungen',
  '6ca6493f': 'Rankings, Vergleiche und Weiterleitungen',
  'c25a4069': 'Aktienseiten, Sitemap und strukturierte Daten',
  'd30c0a60': 'Aktien-URLs und Metadaten',
}
const short = (s: string) => s.slice(8) + '.' + s.slice(5, 7) + '.'
const long = (s: string) => short(s) + s.slice(0, 4)
const num = (n: number, digits = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const format = (k: Measure, n: number) => k === 'ctr' ? num(n, 2) + ' %' : num(n, k === 'position' ? 1 : 0)
const title = (d: Deployment) => changes[d.sha.slice(0, 8)] || d.sha.slice(0, 8)

function Filter({ name, value, options, onChange }: {
  name: string; value: string; options: Record<string, string>; onChange: (value: string) => void
}) {
  return (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
      {name}
      <select className="w-full min-w-0 rounded-md border bg-card px-2 py-2 text-sm text-foreground"
        value={value} onChange={e => onChange(e.target.value)}>
        {Object.entries(options).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  )
}

export function Traffic({ days, deployments }: { days: Omit<Day, 'tests'>[]; deployments: Deployment[] }) {
  const [period, setPeriod] = useState('28')
  const [lang, setLang] = useState('*')
  const [kind, setKind] = useState('*')
  const [device, setDevice] = useState('*')
  const [metric, setMetric] = useState<Measure>('clicks')
  const [showDeploys, setShowDeploys] = useState(true)
  const end = days.at(-1)?.day
  if (!end) return <p className="rounded-xl border bg-card p-6">Noch keine abgeschlossenen Google-Tage importiert.</p>

  const n = Number(period)
  const start = shift(end, 1 - n)
  const byDate = new Map(days.map(d => [d.day, d]))
  const segment = key(lang, kind, device)
  const points = Array.from({ length: n * 2 }, (_, i) => {
    const date = shift(start, i - n)
    const d = byDate.get(date)
    const row = d?.segments[segment]
    const values = row?.impressions ? summarize([row]) : null
    return { date, source: d?.source, row, value: values?.[metric] ?? null }
  })
  const current = points.slice(n)
  const previous = points.slice(0, n)
  const total = summarize(current.map(p => p.row))
  const base = summarize(previous.map(p => p.row))
  const present = current.filter(p => p.row).length
  const compare = present === n && previous.every(p => p.row) && base.impressions > 0
  const marks = new Map<string, Deployment[]>()
  for (const d of deployments) {
    const date = searchDay(new Date(d.occurred_at))
    if (date >= start) marks.set(date, [...(marks.get(date) ?? []), d])
  }
  const relevant = [...marks.entries()]
  const inChart = relevant.filter(([day]) => day <= end)
  const later = relevant.filter(([day]) => day > end).flatMap(([, items]) => items)

  return (
    <section className="space-y-4" aria-label="Suchleistung">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Filter name="Zeitraum" value={period} onChange={setPeriod} options={{ 7: '7 Tage', 28: '28 Tage', 90: '90 Tage' }} />
        <Filter name="Seitentyp" value={kind} onChange={setKind} options={{ '*': 'Alle Seiten', ...kinds }} />
        <Filter name="Sprache der URL" value={lang} onChange={setLang} options={{ '*': 'Alle Sprachen', ...locales }} />
        <Filter name="Gerät" value={device} onChange={setDevice} options={{ '*': 'Alle Geräte', ...devices }} />
      </div>
      <div className="rounded-xl border bg-card">
        <div className="grid grid-cols-2 overflow-hidden rounded-t-xl border-b md:grid-cols-4">
          {(Object.keys(labels) as Measure[]).map(k => {
            const absolute = k === 'ctr' || k === 'position'
            const diff = absolute ? total[k] - base[k] : base[k] ? (total[k] / base[k] - 1) * 100 : null
            const change = compare && diff !== null && total.impressions > 0
              ? (diff > 0 ? '+' : '') + num(diff, k === 'ctr' ? 2 : 1) + (k === 'ctr' ? ' Pp.' : absolute ? '' : ' %') : '–'
            const gain = diff && (k === 'position' ? diff < 0 : diff > 0)
            return (
              <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)}
                className="min-w-0 border-b-2 border-transparent p-3 text-left hover:bg-muted aria-pressed:border-blue-600 aria-pressed:bg-blue-500/5 sm:p-5">
                <span className="block text-sm text-muted-foreground">{labels[k]}</span>
                <strong className="block py-1 text-xl font-semibold tracking-tight tabular-nums xl:text-3xl">
                  {total.impressions ? format(k, total[k]) : '–'}
                </strong>
                <span className={'text-xs tabular-nums ' + (change === '–' || !diff ? 'text-muted-foreground'
                  : gain ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400')}>{change}</span>
              </button>
            )
          })}
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div><strong className="text-foreground">{labels[metric]}</strong> · {short(start)}–{long(end)}
              {compare ? ' im Vergleich zu ' + short(previous[0].date) + '–' + long(previous[n - 1].date) : ' · Vorperiode unvollständig'}
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showDeploys} onChange={e => setShowDeploys(e.target.checked)} />
              Deployments anzeigen
            </label>
          </div>
          {present < n && <p className="text-sm text-amber-700 dark:text-amber-400">
            {present} von {n} Tagen mit Daten. Die Summen enthalten nur Tage mit Messwerten.
          </p>}
          {total.impressions ? <div className="h-64 min-w-0 sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={current} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tickFormatter={short} tickLine={false} axisLine={false} minTickGap={24} fontSize={11} />
                <YAxis reversed={metric === 'position'} domain={metric === 'position' ? ['auto', 'auto'] : [0, 'auto']}
                  tickFormatter={v => num(v, metric === 'ctr' ? 2 : metric === 'position' ? 1 : 0)}
                  tickLine={false} axisLine={false} width={55} fontSize={11} />
                {showDeploys && inChart.map(([date, items]) => <ReferenceLine x={date} key={date}
                  stroke={items.some(d => changes[d.sha.slice(0, 8)]) ? '#d97706' : '#94a3b8'}
                  strokeDasharray="3 4" strokeOpacity={0.8} />)}
                <Tooltip content={({ label, payload }) => {
                  if (!label || !payload?.length) return null
                  const events = showDeploys ? marks.get(String(label)) ?? [] : []
                  return <div className="max-w-60 rounded-lg border bg-card p-3 text-xs shadow-md">
                    <p>{long(String(label))}</p>
                    <p className="my-1 font-semibold">{labels[metric]} · {format(metric, Number(payload[0].value))}</p>
                    {events.length > 0 && <p>{events.length} Deployments · {events.map(title).join(', ')}</p>}
                  </div>
                }} />
                <Line dataKey="value" stroke="#2563eb" strokeWidth={2.5} dot={n === 7} activeDot={{ r: 4 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div> : <p className="py-10 text-center text-sm text-muted-foreground">Für diese Auswahl liegen keine Messwerte vor.</p>}
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            <p>Google Websuche · Pacific Time · {lang === '*' && kind === '*' ? 'Property-Werte.' : 'Nach URL gruppiert. Mehrere Treffer pro Suche können mitzählen.'}
              {current.some(p => p.source === 'export') && ' Enthält CSV-Exporte mit eingeschränkter Filterauswahl.'}</p>
            {device !== '*' && (lang !== '*' || kind !== '*') &&
              <p>Bei kombinierten URL- und Gerätefiltern liefert Google weniger Daten. Die Gerätewerte können in Summe unter „Alle Geräte“ liegen.</p>}
            {showDeploys && <p>Gestrichelte Linien markieren Deployment-Tage, Orange die bekannten SEO-Änderungen.</p>}
            {later.length > 0 && <p>{later.length} Deployments nach dem letzten Google-Tag · {later.slice(0, 3).map(title).join(', ')}</p>}
          </div>
          <details className="border-t pt-3 text-sm">
            <summary className="cursor-pointer font-medium">Produktionsdeployments seit {long(start)} ({relevant.flatMap(([, items]) => items).length})</summary>
            <ul className="mt-3 max-h-64 divide-y overflow-y-auto text-xs">
              {relevant.flatMap(([date, items]) => items.map(d => (
                <li key={d.id} className="flex flex-wrap gap-x-3 gap-y-1 py-2">
                  <time>{long(date)}</time><code>{d.sha.slice(0, 8)}</code>
                  <span>{changes[d.sha.slice(0, 8)]}</span>
                  <span className="ml-auto text-muted-foreground">
                    {d.source === 'vercel' ? 'Freigabe' : d.source === 'build' ? 'Build-Start' : 'Erstmals erfasst'}
                  </span>
                </li>
              )))}
            </ul>
          </details>
        </div>
      </div>
    </section>
  )
}
