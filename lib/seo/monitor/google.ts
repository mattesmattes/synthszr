import { confirmedCrawl, PROPERTY, snapshot, testPaths, type Crawls, type SearchRow } from './metrics'

const endpoint = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(PROPERTY)
const inspection = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'
export const READ_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'

export class SearchError extends Error {
  constructor(message: string, readonly status?: number) { super(message) }
}

async function request(url: string, token: string, body?: object) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new SearchError('Google ' + response.status, response.status)
  return response.json()
}

export async function verifyProperty(token: string) {
  const site = await request(endpoint, token)
  if (site.siteUrl !== PROPERTY || !['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(site.permissionLevel)) {
    throw new SearchError('Kein Zugriff auf die Property')
  }
}

async function query(token: string, startDate: string, endDate: string, dimensions: string[], startRow = 0) {
  const { rows = [] } = await request(endpoint + '/searchAnalytics/query', token, {
    type: 'web', dataState: 'final', startDate, endDate, startRow, rowLimit: 25000,
    dimensions, aggregationType: dimensions.includes('page') ? 'byPage' : 'byProperty',
  })
  if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row.keys) ||
    ![row.clicks, row.impressions, row.position].every(Number.isFinite))) {
    throw new SearchError('Ungültige Search-Console-Antwort')
  }
  return rows as SearchRow[]
}

export async function getPropertyDays(token: string, from: string, until: string) {
  const result = new Map<string, SearchRow[]>()
  const rows = await query(token, from, until, ['date', 'device'])
  for (const row of rows) {
    const day = row.keys[0]
    result.set(day, [...(result.get(day) ?? []), row])
  }
  if (!result.size) throw new SearchError('Keine abgeschlossenen Google-Tage verfügbar')
  return result
}

async function loadPages(token: string, day: string, dimensions: string[]) {
  const pages: SearchRow[] = []
  for (;;) {
    const batch = await query(token, day, day, dimensions, pages.length)
    pages.push(...batch)
    if (batch.length < 25000) break
    if (pages.length >= 50000) throw new SearchError('Seitenlimit von Google erreicht')
  }
  return pages
}

export async function loadDay(token: string, day: string, property: SearchRow[]) {
  const pages = await loadPages(token, day, ['page'])
  const byDevice = await loadPages(token, day, ['page', 'device'])
  return snapshot(day, property, pages, byDevice)
}

// Inspect only the fixed title cohorts and retain the first confirmed post-deployment crawl.
// Limit the request rate and checkpoint progress even if Google interrupts a batch.
export async function inspectTitles(token: string, crawls: Crawls, pending: string[], deadline: number) {
  let remaining = pending.length
  let failure: unknown
  while (remaining && Date.now() < deadline) {
    const batch = pending.slice(0, Math.min(4, remaining))
    if (batch.some(path => !testPaths.has(path))) throw new SearchError('Unbekannte Testseite')
    const results = await Promise.allSettled(batch.map(async path => {
      const data = await request(inspection, token, {
        siteUrl: PROPERTY, inspectionUrl: PROPERTY.slice(0, -1) + path, languageCode: 'de-DE',
      })
      return confirmedCrawl(path, data.inspectionResult?.indexStatusResult)
    }))
    // Retain successful checks even when one URL fails. Rotate failures behind
    // unchecked URLs, but do not keep hitting Google on quota or access errors.
    pending.splice(0, batch.length)
    remaining -= batch.length
    let stop = true
    for (const [i, result] of results.entries()) {
      if (result.status === 'fulfilled') {
        stop = false
        if (result.value) crawls[batch[i]] = result.value
      } else {
        pending.push(batch[i])
        failure = result.reason
      }
    }
    if (stop || results.some(r => r.status === 'rejected' && r.reason instanceof SearchError &&
      [401, 403, 429].includes(r.reason.status ?? 0))) break
    if (remaining) await new Promise(resolve => setTimeout(resolve, 500))
  }
  if (failure) throw failure
}
