import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { runMonitor, queueDays } from '@/lib/seo/monitor/sync'
import { BASELINE, PROPERTY, testPaths } from '@/lib/seo/monitor/metrics'
import { GET } from '@/app/api/cron/seo-monitor/route'

const db = vi.hoisted(() => ({
  state: new Map<string, unknown>(), release: vi.fn(), observe: vi.fn(), save: vi.fn(),
  token: vi.fn(), locked: false,
}))
vi.mock('@/lib/seo/monitor/access', () => ({ getSearchAccess: db.token }))
vi.mock('@/lib/seo/monitor/store', () => ({
  readState: async (name: string) => db.state.get(name),
  writeState: async (name: string, data: object) => db.state.set(name, structuredClone(data)),
  claim: async () => db.locked ? undefined : db.release,
  observeDeployment: db.observe,
  importedDays: async () => new Set(),
  saveDay: db.save,
}))

const now = '2026-12-29T08:05:00.000Z'
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(now))
  db.state.clear()
  db.locked = false
  db.token.mockResolvedValue('fake')
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('SEO monitor cron', () => {
  it('rejects anonymous requests before observing a deployment', async () => {
    expect((await GET(new NextRequest('https://example.org/api/cron/seo-monitor'))).status).toBe(401)
    expect(db.observe).not.toHaveBeenCalled()
  })
  it('checks deployment markers between imports without calling Google', async () => {
    db.state.set('sync', { finished: now })
    expect(await runMonitor()).toBe('idle')
    expect(db.observe).toHaveBeenCalledTimes(1)
    expect(db.token).not.toHaveBeenCalled()
  })
  it('respects concurrent imports and releases the lease on errors', async () => {
    db.locked = true
    expect(await runMonitor()).toBe('busy')
    expect(db.release).not.toHaveBeenCalled()
    db.locked = false
    db.token.mockRejectedValueOnce(new Error('sensitive OAuth data'))
    expect(await runMonitor()).toBe('error')
    expect(JSON.stringify(db.state.get('sync'))).not.toContain('sensitive')
    expect(db.release).toHaveBeenCalledTimes(1)
    expect(await runMonitor()).toBe('waiting')
  })
  it('loads one missing day, inspects only outstanding test URLs and skips further calls that day', async () => {
    const path = [...testPaths][0]
    const data = { clicks: 2, impressions: 3, position: 4 }
    db.state.set('inspection', { date: now.slice(0, 10), pending: [path], crawls: {} })
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ rows: [{ keys: ['2026-12-26', 'MOBILE'], ...data }] }))
      .mockResolvedValueOnce(Response.json({ rows: [{ keys: [PROPERTY.slice(0, -1) + path], ...data }] }))
      .mockResolvedValueOnce(Response.json({ rows: [{ keys: [PROPERTY.slice(0, -1) + path, 'MOBILE'], ...data }] }))
      .mockResolvedValueOnce(Response.json({ inspectionResult: { indexStatusResult: {
        lastCrawlTime: '2026-12-28T12:00:00Z', pageFetchState: 'SUCCESSFUL', verdict: 'PASS',
      } } }))
    expect(await runMonitor()).toBe('complete')
    expect(db.save).toHaveBeenCalledWith(expect.objectContaining({ day: '2026-12-26', source: 'api' }))
    expect(db.state.get('inspection')).toMatchObject({ pending: [], crawls: { [path]: '2026-12-28' } })
    expect(await runMonitor()).toBe('idle')
    vi.setSystemTime(new Date('2026-12-30T07:55:00Z'))
    expect(await runMonitor()).toBe('idle')
    expect(fetch).toHaveBeenCalledTimes(4)
  })
  it('prioritizes recent gaps and the fixed baseline without duplicating already imported dates', () => {
    const recent = Array.from({ length: 15 }, (_, i) => '2027-01-' + (i + 10))
    const days = queueDays([BASELINE, ...recent, '2026-12-20'], new Set(['2026-12-20']))
    expect(days.slice(-2)).toEqual([BASELINE, recent[0]])
    expect(days).toHaveLength(16)
  })
})
