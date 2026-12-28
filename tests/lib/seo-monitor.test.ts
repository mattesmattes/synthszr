import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BASELINE, LAUNCH, PROPERTY, classify, confirmedCrawl, evaluateExperiment,
  key, searchDay, shift, snapshot, summarize, testPaths, type Day,
} from '@/lib/seo/monitor/metrics'
import { getPropertyDays, inspectTitles, loadDay, verifyProperty } from '@/lib/seo/monitor/google'

const day = '2026-12-22'
const measure = (clicks = 1, impressions = 10, position = 3) => ({ clicks, impressions, position })
const property = [{ keys: [day, 'MOBILE'], ...measure(2, 30, 5) }, { keys: [day, 'DESKTOP'], ...measure(3, 90, 9) }]
const [control, legacy] = [...testPaths]
const page = (path: string, device: string) => ({ keys: [PROPERTY.slice(0, -1) + path, device], ...measure() })
const unsplit = (path: string) => ({ keys: [PROPERTY.slice(0, -1) + path], ...measure(17, 7724, 17.14) })

afterEach(() => { vi.unstubAllGlobals() })

describe('Daily Search Console snapshots', () => {
  it('keeps property totals separate and weights positions and CTR', () => {
    const daily = snapshot(day, property, [unsplit(control), unsplit('/en/stocks/abc')], [
      page(control, 'MOBILE'), page(control, 'DESKTOP'), page('/en/stocks/abc', 'DESKTOP'),
    ])
    expect(daily.segments[key()]).toEqual(measure(5, 120, 8))
    expect(daily.segments[key('*', '*', 'DESKTOP')]).toEqual(measure(3, 90, 9))
    expect(daily.segments[key('de', 'glossary')]).toEqual(measure(17, 7724, 17.14))
    expect(daily.segments[key('de', '*', 'MOBILE')]).toEqual(measure())
    expect(daily.segments[key('en', 'companies', 'DESKTOP')]).toEqual(measure())
    expect(daily.tests).toEqual({ [control]: measure(17, 7724, 17.14) })
    expect(summarize([measure(), measure(2, 90, 13)])).toEqual({ ...measure(3, 100, 12), ctr: 3 })
  })

  it('groups locale and page type independently', () => {
    expect(classify('/de')).toEqual({ locale: 'de', kind: 'home' })
    expect(classify('/fr/rankings/vs/x')).toEqual({ locale: 'fr', kind: 'rankings' })
    expect(classify('/en/companies/a')).toEqual({ locale: 'en', kind: 'companies' })
    expect(classify('/de/posts/a')).toEqual({ locale: 'de', kind: 'posts' })
    expect(classify('/wrapped')).toEqual({ locale: 'other', kind: 'other' })
  })

  it('rejects absent and out-of-property data instead of inventing zeros', () => {
    expect(() => snapshot(day, property, [], [page(legacy, 'DESKTOP')])).toThrow()
    expect(() => snapshot(day, property, [unsplit(legacy)], [])).toThrow()
    expect(() => snapshot(day, [], [unsplit(legacy)], [page(legacy, 'DESKTOP')])).toThrow()
    expect(() => snapshot(day, property, [unsplit(legacy)], [{ ...measure(), keys: ['https://other.example/', 'MOBILE'] }])).toThrow()
  })

  it('uses Pacific calendar days even across DST', () => {
    expect(searchDay(new Date('2026-12-28T07:59:59Z'))).toBe('2026-12-27')
    expect(searchDay(new Date('2026-07-28T07:00:00Z'))).toBe('2026-07-28')
    expect(shift('2027-01-01', -1)).toBe('2026-12-31')
  })

  it('uses only the fixed property, final days, web search and separate aggregation modes', async () => {
    const mock = vi.fn().mockResolvedValueOnce(Response.json({ siteUrl: PROPERTY, permissionLevel: 'siteRestrictedUser' }))
      .mockResolvedValueOnce(Response.json({ rows: property }))
      .mockResolvedValueOnce(Response.json({ rows: [unsplit(legacy)] }))
      .mockResolvedValueOnce(Response.json({ rows: [page(legacy, 'MOBILE')] }))
    vi.stubGlobal('fetch', mock)
    await verifyProperty('test')
    const dates = await getPropertyDays('test', day, day)
    const data = await loadDay('test', day, dates.get(day)!)
    expect(data.tests[legacy]).toEqual(measure(17, 7724, 17.14))
    for (const [url, init] of mock.mock.calls.slice(1)) {
      expect(url).toBe('https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(PROPERTY) + '/searchAnalytics/query')
      expect(JSON.parse(init.body)).toMatchObject({ type: 'web', dataState: 'final', rowLimit: 25000 })
    }
    expect(JSON.parse(mock.mock.calls[1][1].body)).toMatchObject({ dimensions: ['date', 'device'], aggregationType: 'byProperty' })
    expect(JSON.parse(mock.mock.calls[2][1].body)).toMatchObject({ dimensions: ['page'], aggregationType: 'byPage' })
    expect(JSON.parse(mock.mock.calls[3][1].body)).toMatchObject({ dimensions: ['page', 'device'], aggregationType: 'byPage' })
  })

  it('does not retain a partial date when Google fails during pagination', async () => {
    const mock = vi.fn().mockResolvedValueOnce(Response.json({ rows: Array(25000).fill(page(legacy, 'DESKTOP')) }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
    vi.stubGlobal('fetch', mock)
    await expect(loadDay('test', day, property)).rejects.toThrow('Google 429')
    expect(JSON.parse(mock.mock.calls[1][1].body).startRow).toBe(25000)
  })
})

describe('Paired glossary experiments', () => {
  const status = { lastCrawlTime: LAUNCH, verdict: 'PASS', pageFetchState: 'SUCCESSFUL' }
  const crawls = Object.fromEntries([...testPaths].map(path => [path, '2026-12-28']))
  function sample(after: boolean, i: number): Day {
    return {
      day: shift(after ? '2026-12-29' : BASELINE, i),
      source: 'api', segments: {},
      tests: Object.fromEntries([...testPaths].map((path, j) => [
        path, measure(after && j % 2 ? 2 : 1, 100, 7),
      ])),
    }
  }
  const days = [...Array.from({ length: 7 }, (_, i) => sample(false, i)), ...Array.from({ length: 28 }, (_, i) => sample(true, i))]

  it('requires canonical successful recrawl since launch', async () => {
    expect(confirmedCrawl(control, { ...status, lastCrawlTime: '2026-12-28T08:19:15Z' })).toBeUndefined()
    expect(confirmedCrawl(control, { ...status, googleCanonical: PROPERTY })).toBeUndefined()
    expect(confirmedCrawl(control, { ...status, verdict: 'NEUTRAL' })).toBeUndefined()
    const mock = vi.fn().mockResolvedValueOnce(Response.json({ inspectionResult: { indexStatusResult: status } }))
    vi.stubGlobal('fetch', mock)
    const pending = [control]
    const result = {}
    await inspectTitles('test', result, pending, Date.now() + 1000)
    expect(pending).toHaveLength(0)
    expect(result).toEqual({ [control]: '2026-12-28' })
    expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({ siteUrl: PROPERTY, inspectionUrl: PROPERTY.slice(0, -1) + control })
  })

  it('preserves successful inspections when a single URL fails and retries only that URL', async () => {
    const ok = () => Response.json({ inspectionResult: { indexStatusResult: status } })
    const mock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', mock)
    const pending = [control, legacy]
    const result = {}
    await expect(inspectTitles('test', result, pending, Date.now() + 1000)).rejects.toThrow('Google 500')
    expect(result).toEqual({ [legacy]: '2026-12-28' })
    expect(pending).toEqual([control])
    await inspectTitles('test', result, pending, Date.now() + 1000)
    expect(pending).toHaveLength(0)
    expect(mock).toHaveBeenCalledTimes(3)
  })

  it('stops the current run when Google reports a quota error', async () => {
    const pending = [...testPaths].slice(0, 6)
    const initial = [...pending]
    const mock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockImplementation(() => Promise.resolve(Response.json({ inspectionResult: { indexStatusResult: status } })))
    vi.stubGlobal('fetch', mock)
    await expect(inspectTitles('test', {}, pending, Date.now() + 2000)).rejects.toThrow('Google 429')
    expect(pending).toEqual([initial[4], initial[5], initial[0]])
    expect(mock).toHaveBeenCalledTimes(4)
  })

  it.each([['de', 71], ['en', 92]] as const)('compares matched %s pairs over complete periods', (lang, count) => {
    expect(evaluateExperiment(lang, days, crawls)).toMatchObject({
      total: count, checked: count, matched: count, effect: 1, rankEffect: 0, reason: null,
    })
  })

  it('excludes partial periods, late crawls, exports and incomplete pairs', () => {
    expect(evaluateExperiment('de', days.slice(1), crawls).effect).toBeNull()
    expect(evaluateExperiment('de', [...days.slice(0, -1), { ...days.at(-1)!, source: 'export' }], crawls).effect).toBeNull()
    expect(evaluateExperiment('de', days, { [control]: '2026-12-28' }).checked).toBe(0)
    expect(evaluateExperiment('de', days, { ...crawls, [legacy]: '2026-12-29' }).matched).toBe(70)
    const partial = days.map(d => ({ ...d, tests: { ...d.tests, [control]: measure(0, 0) } }))
    expect(evaluateExperiment('de', partial, crawls).matched).toBe(70)
    expect(evaluateExperiment('de', days, { [control]: '2026-12-28', [legacy]: '2026-12-28' }).reason).toContain('Paare')
  })
})
