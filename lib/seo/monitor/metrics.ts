import { ALL_LOCALES } from '@/lib/i18n/config'
import pairs from '@/lib/glossary/title-pairs.json'

export const PROPERTY = 'https://www.synthszr.com/'
export const LAUNCH = '2026-12-28T08:19:17.634Z'
export const BASELINE = '2026-12-14'
export const languages = ['de', 'en'] as const
export const kinds = {
  home: 'Startseiten', glossary: 'Lexikon', rankings: 'Rankings',
  posts: 'Artikel', companies: 'Unternehmen & Aktien', other: 'Weitere Seiten',
}
export const devices = { DESKTOP: 'Desktop', MOBILE: 'Mobil', TABLET: 'Tablet' }
export const locales = {
  de: 'Deutsch', en: 'Englisch', fr: 'Französisch', nds: 'Plattdeutsch', cs: 'Tschechisch',
  es: 'Spanisch', it: 'Italienisch', pt: 'Portugiesisch', nl: 'Niederländisch', pl: 'Polnisch', other: 'Ohne Sprachcode',
}

export type Metric = { clicks: number; impressions: number; position: number }
export type Day = {
  day: string
  source: 'api' | 'export'
  segments: Record<string, Metric>
  tests: Record<string, Metric>
}
export type Deployment = {
  id: string
  sha: string
  occurred_at: string
  source: 'build' | 'observed' | 'vercel'
}
export type SearchRow = Metric & { keys: string[] }
export type Crawls = Record<string, string>
export type Locale = typeof languages[number]

const pacific = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' })
export function searchDay(date: Date) { return pacific.format(date) }
export function shift(day: string, n: number) {
  return new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10)
}
export function key(locale = '*', kind = '*', device = '*') {
  return [locale, kind, device].join('|')
}

function pairPaths(lang: Locale) {
  return pairs[lang].map(pair => pair.map(slug => '/' + lang + '/glossary/' + slug))
}
export const testPaths = new Set(languages.flatMap(lang => pairPaths(lang).flat()))

export function classify(path: string) {
  const parts = path.split('/').filter(Boolean)
  const locale = (ALL_LOCALES as string[]).includes(parts[0]) ? parts.shift()! : 'other'
  const section = parts[0]
  if (!section) return { locale, kind: 'home' }
  if (section === 'stocks' || section === 'companies') return { locale, kind: 'companies' }
  const kind = ['glossary', 'posts', 'rankings'].includes(section) ? section : 'other'
  return { locale, kind }
}

function combine(a: Metric | undefined, b: Metric): Metric {
  const impressions = (a?.impressions ?? 0) + b.impressions
  return {
    clicks: (a?.clicks ?? 0) + b.clicks,
    impressions,
    position: impressions ? ((a ? a.position * a.impressions : 0) + b.position * b.impressions) / impressions : 0,
  }
}

export function summarize(rows: (Metric | undefined)[]) {
  const m = rows.reduce<Metric>((acc, row) => row ? combine(acc, row) : acc,
    { clicks: 0, impressions: 0, position: 0 })
  return { ...m, ctr: m.impressions ? m.clicks * 100 / m.impressions : 0 }
}

// Property-level rows count a search result once even if several of our pages appeared.
// Only use the by-page query for dimensions that require URL information.
export function snapshot(day: string, property: SearchRow[], pages: SearchRow[], byDevice: SearchRow[]): Day {
  const segments: Day['segments'] = {}
  const tests: Day['tests'] = {}
  if (!property.length || !pages.length || !byDevice.length) throw new Error('Missing Search Console data')
  for (const row of property) {
    const [date, device] = row.keys
    if (date !== day || !device) throw new Error('Unexpected day')
    for (const id of [key(), key('*', '*', device)]) segments[id] = combine(segments[id], row)
  }
  // Google can omit rows when device is added, even below the row limit.
  // Never derive unfiltered page metrics or title samples by summing device rows.
  function addPage(row: SearchRow, split: boolean) {
    const [url, device = '*'] = row.keys
    if (!url.startsWith(PROPERTY) || split !== (device !== '*')) throw new Error('Unexpected page')
    const path = new URL(url).pathname.replace(/\/$/, '') || '/'
    const { locale, kind } = classify(path)
    for (const id of [
      key(locale, '*', device), key('*', kind, device), key(locale, kind, device),
    ]) segments[id] = combine(segments[id], row)
    if (!split && testPaths.has(path) && url === PROPERTY.slice(0, -1) + path) {
      tests[path] = combine(tests[path], row)
    }
  }
  for (const row of pages) addPage(row, false)
  for (const row of byDevice) addPage(row, true)
  return { day, source: 'api', segments, tests }
}

export function confirmedCrawl(path: string, status?: {
  verdict?: string; lastCrawlTime?: string; pageFetchState?: string; googleCanonical?: string
}) {
  if (!status?.lastCrawlTime || status.verdict !== 'PASS' || status.pageFetchState !== 'SUCCESSFUL') return
  if (status.googleCanonical && status.googleCanonical !== PROPERTY.slice(0, -1) + path) return
  const date = new Date(status.lastCrawlTime)
  if (date.getTime() >= Date.parse(LAUNCH)) return searchDay(date)
}

export function evaluateExperiment(lang: Locale, days: Omit<Day, 'segments'>[], crawls: Crawls) {
  const paths = pairPaths(lang)
  const api = new Map(days.filter(d => d.source === 'api').map(d => [d.day, d.tests]))
  const latest = [...api.keys()].sort().at(-1)
  const before = Array.from({ length: 7 }, (_, i) => api.get(shift(BASELINE, i)))
  const after = latest ? Array.from({ length: 28 }, (_, i) => api.get(shift(latest, i - 27))) : []
  const first = latest ? shift(latest, -27) : undefined
  const complete = before.every(Boolean) && after.length === 28 && after.every(Boolean)
  const checked = paths.filter(pair => pair.every(path => crawls[path]))
  const eligible = checked.filter(pair => complete && first && pair.every(path => crawls[path] < first))
  const matched = eligible.filter(pair => pair.every(path =>
    [before, after].every(period => period.some(d => d?.[path]?.impressions))))
  const results = [0, 1].map(side => {
    const total = (window: typeof before) => summarize(
      matched.flatMap(pair => window.map(d => d?.[pair[side]])))
    return { before: total(before), after: total(after) }
  })
  const [a, b] = results
  const effect = (b.after.ctr - b.before.ctr) - (a.after.ctr - a.before.ctr)
  const rankEffect = (b.after.position - b.before.position) - (a.after.position - a.before.position)
  const reason = !checked.length ? 'Warte auf erneuten Crawl'
    : !before.every(Boolean) ? 'Basisdaten fehlen noch'
    : !eligible.length ? 'Warte auf 28 vollständige Tage nach dem Crawl'
    : matched.length < paths.length * 0.6 ? 'Zu wenige vergleichbare Paare'
    : results.some(r => Math.min(r.before.clicks, r.after.clicks) < 50) ? 'Zu wenige Klicks'
    : Math.abs(rankEffect) > 2 ? 'Positionen haben sich unterschiedlich entwickelt'
    : null
  return {
    lang, total: paths.length, recrawled: paths.flat().filter(path => crawls[path]).length,
    checked: checked.length, matched: matched.length, results, first, latest, reason,
    effect: matched.length ? effect : null, rankEffect: matched.length ? rankEffect : null,
  }
}
