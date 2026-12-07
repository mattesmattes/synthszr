import type { HealthResult } from '@/lib/health/check'
import type { CacheHealth } from '@/lib/health/cache-check'
import type { StatusBarDay, StatusBarLevel } from '@/components/ui/status-bars'

export const HEALTH_HISTORY_SETTINGS_KEY = 'health_check_history'
const MAX_INCIDENTS_PER_DAY = 5

export interface HealthIncident {
  at: string
  summary: string
}

export interface HealthHistoryDay {
  date: string
  status: 'operational' | 'degraded' | 'down'
  checks: number
  failedRuns: number
  cacheFailures: number
  worstFailedCount: number
  incidents: HealthIncident[]
}

const SEVERITY_RANK: Record<'operational' | 'degraded' | 'down', number> = {
  operational: 0,
  degraded: 1,
  down: 2,
}

/** Local `YYYY-MM-DD` date key in the target timezone (falls back to UTC on invalid tz). */
export function dayKeyInTimeZone(date: Date, tz = 'Europe/Berlin'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function localTimeHHMM(date: Date, tz = 'Europe/Berlin'): string {
  try {
    return date.toLocaleTimeString('de-DE', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return date.toISOString().slice(11, 16)
  }
}

/** Chronological list of `days` calendar date keys ending on `todayKey` (DST-safe via UTC date math). */
function recentDateKeys(days: number, now: Date, tz: string): string[] {
  const todayKey = dayKeyInTimeZone(now, tz)
  const [y, m, d] = todayKey.split('-').map(Number)
  const out: string[] = []
  for (let i = days - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(y, m - 1, d - i, 12, 0, 0)).toISOString().slice(0, 10))
  }
  return out
}

function classifyRun(
  health: HealthResult & { cache?: CacheHealth },
): { status: 'operational' | 'degraded' | 'down'; summary: string | null } {
  const failedCount = health.failed?.length ?? 0
  const cacheDown = health.cache ? !health.cache.healthy : false
  if (failedCount > 0) {
    const sample = health.failed
      .slice(0, 2)
      .map((f) => `${f.url.replace(/^https?:\/\/[^/]+/, '') || '/'} (${f.error ? 'Netz' : f.status})`)
      .join(', ')
    return {
      status: 'down',
      summary: `${failedCount} von ${health.checked} Seiten ausgefallen: ${sample}`,
    }
  }
  if (cacheDown) {
    return {
      status: 'degraded',
      summary: `Geteilter Cache gestört (${health.cache?.error ?? 'Fehler'})`,
    }
  }
  return { status: 'operational', summary: null }
}

/**
 * Merges a single health-check run into the stored daily history.
 * Daily severity is monotonic (`down > degraded > operational`) so intra-day outages remain visible.
 */
export function mergeHealthHistoryDay(
  existing: HealthHistoryDay[],
  health: HealthResult & { cache?: CacheHealth },
  maxDays = 30,
  tz = 'Europe/Berlin',
): HealthHistoryDay[] {
  const parsedDate = new Date(health.checkedAt)
  const validDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate
  const dateKey = dayKeyInTimeZone(validDate, tz)
  const { status: runStatus, summary } = classifyRun(health)
  const failedCount = health.failed?.length ?? 0
  const cacheDown = health.cache ? !health.cache.healthy : false

  const byDate = new Map<string, HealthHistoryDay>()
  for (const row of Array.isArray(existing) ? existing : []) {
    if (row && typeof row.date === 'string') {
      byDate.set(row.date, {
        date: row.date,
        status: row.status === 'down' || row.status === 'degraded' ? row.status : 'operational',
        checks: typeof row.checks === 'number' ? row.checks : 0,
        failedRuns: typeof row.failedRuns === 'number' ? row.failedRuns : 0,
        cacheFailures: typeof row.cacheFailures === 'number' ? row.cacheFailures : 0,
        worstFailedCount: typeof row.worstFailedCount === 'number' ? row.worstFailedCount : 0,
        incidents: Array.isArray(row.incidents) ? row.incidents.slice(0, MAX_INCIDENTS_PER_DAY) : [],
      })
    }
  }

  const prev = byDate.get(dateKey)
  const nextStatus =
    prev && SEVERITY_RANK[prev.status] > SEVERITY_RANK[runStatus]
      ? prev.status
      : runStatus

  const incidents = prev ? [...prev.incidents] : []
  if (summary && incidents.length < MAX_INCIDENTS_PER_DAY) {
    incidents.push({ at: localTimeHHMM(validDate, tz), summary })
  }

  byDate.set(dateKey, {
    date: dateKey,
    status: nextStatus,
    checks: (prev?.checks ?? 0) + 1,
    failedRuns: (prev?.failedRuns ?? 0) + (failedCount > 0 ? 1 : 0),
    cacheFailures: (prev?.cacheFailures ?? 0) + (cacheDown ? 1 : 0),
    worstFailedCount: Math.max(prev?.worstFailedCount ?? 0, failedCount),
    incidents,
  })

  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-maxDays)
}

export function buildHealthStatusBars(
  history: HealthHistoryDay[],
  latest?: (HealthResult & { cache?: CacheHealth }) | null,
  days = 30,
  now = new Date(),
  tz = 'Europe/Berlin',
): StatusBarDay[] {
  let effectiveHistory = Array.isArray(history) ? [...history] : []
  if (latest?.checkedAt) {
    const latestKey = dayKeyInTimeZone(new Date(latest.checkedAt), tz)
    const existingForLatest = effectiveHistory.find((d) => d.date === latestKey)
    const { status: latestStatus } = classifyRun(latest)
    if (
      !existingForLatest ||
      SEVERITY_RANK[latestStatus] > SEVERITY_RANK[existingForLatest.status]
    ) {
      effectiveHistory = mergeHealthHistoryDay(effectiveHistory, latest, days, tz)
    }
  }

  const byDate = new Map(effectiveHistory.map((d) => [d.date, d]))
  return recentDateKeys(days, now, tz).map((date) => {
    const row = byDate.get(date)
    if (!row) {
      return {
        date,
        status: 'unknown',
        summary: 'Kein Health-Check protokolliert',
      }
    }
    const summary =
      row.status === 'operational'
        ? `${row.checks} ${row.checks === 1 ? 'Prüfung' : 'Prüfungen'} ohne Störung`
        : row.status === 'degraded'
        ? `${row.cacheFailures}× Cache-Störung (${row.checks} Prüfungen)`
        : `${row.failedRuns} ${row.failedRuns === 1 ? 'Ausfall' : 'Ausfälle'} (${row.checks} Prüfungen)`
    return {
      date,
      status: row.status,
      summary,
      details: row.incidents.map((inc) => `${inc.at} · ${inc.summary}`),
    }
  })
}

export interface PipelinePostRecord {
  created_at: string
  status: string
  title?: string | null
}

export function buildPipelineStatusBars(
  posts: PipelinePostRecord[],
  days = 30,
  now = new Date(),
  tz = 'Europe/Berlin',
): StatusBarDay[] {
  const todayKey = dayKeyInTimeZone(now, tz)
  const grouped = new Map<string, { published: string[]; drafts: string[] }>()

  for (const post of posts) {
    const d = new Date(post.created_at)
    if (Number.isNaN(d.getTime())) continue
    const key = dayKeyInTimeZone(d, tz)
    const bucket = grouped.get(key) ?? { published: [], drafts: [] }
    const label = (post.title || 'Ohne Titel').trim()
    if (post.status === 'published') {
      bucket.published.push(label)
    } else {
      bucket.drafts.push(label)
    }
    grouped.set(key, bucket)
  }

  return recentDateKeys(days, now, tz).map((date) => {
    const bucket = grouped.get(date)
    const pubCount = bucket?.published.length ?? 0
    const draftCount = bucket?.drafts.length ?? 0

    let status: StatusBarLevel
    let summary: string
    let details: string[] | undefined

    if (pubCount >= 1) {
      status = 'operational'
      summary = `${pubCount} Artikel veröffentlicht`
      details = bucket!.published.slice(0, 2)
    } else if (draftCount >= 1) {
      status = 'degraded'
      summary = `Nur Entwurf (${draftCount}), noch nicht veröffentlicht`
      details = bucket!.drafts.slice(0, 2)
    } else if (date === todayKey) {
      status = 'unknown'
      summary = 'Heute noch kein Artikel'
    } else {
      status = 'down'
      summary = 'Kein Artikel erschienen'
    }

    return { date, status, summary, details }
  })
}

export function computeUptimePercent(days: StatusBarDay[]): number | null {
  const observed = days.filter((d) => d.status !== 'unknown')
  if (observed.length === 0) return null
  const operationalCount = observed.filter((d) => d.status === 'operational').length
  return Math.round((operationalCount / observed.length) * 1000) / 10
}
