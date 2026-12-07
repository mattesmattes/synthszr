import { describe, it, expect } from 'vitest'
import type { HealthResult } from '@/lib/health/check'
import type { CacheHealth } from '@/lib/health/cache-check'
import {
  buildHealthStatusBars,
  buildPipelineStatusBars,
  computeUptimePercent,
  mergeHealthHistoryDay,
  type HealthHistoryDay,
} from '@/lib/health/history'

function makeHealth(
  overrides: Partial<HealthResult & { cache?: CacheHealth }> = {},
): HealthResult & { cache?: CacheHealth } {
  return {
    healthy: true,
    checked: 10,
    failed: [],
    results: [],
    checkedAt: '2026-12-07T08:00:00.000Z',
    cache: { healthy: true },
    ...overrides,
  }
}

describe('mergeHealthHistoryDay', () => {
  it('keeps daily severity monotonic (operational -> down -> operational stays down)', () => {
    let history: HealthHistoryDay[] = []
    history = mergeHealthHistoryDay(history, makeHealth({ checkedAt: '2026-12-07T04:00:00.000Z' }))
    expect(history[0].status).toBe('operational')

    history = mergeHealthHistoryDay(
      history,
      makeHealth({
        healthy: false,
        checkedAt: '2026-12-07T08:00:00.000Z',
        failed: [{ url: 'https://www.synthszr.com/de', status: 500, ms: 120 }],
      }),
    )
    expect(history[0].status).toBe('down')
    expect(history[0].failedRuns).toBe(1)

    history = mergeHealthHistoryDay(history, makeHealth({ checkedAt: '2026-12-07T12:00:00.000Z' }))
    expect(history[0].status).toBe('down')
    expect(history[0].checks).toBe(3)
    expect(history[0].worstFailedCount).toBe(1)
  })

  it('marks cache-only failures as degraded and caps incidents at 5 per day', () => {
    let history: HealthHistoryDay[] = []
    for (let i = 0; i < 7; i++) {
      history = mergeHealthHistoryDay(
        history,
        makeHealth({
          healthy: false,
          checkedAt: `2026-12-07T0${i}:15:00.000Z`,
          cache: { healthy: false, error: 'Upstash timeout' },
        }),
      )
    }
    expect(history).toHaveLength(1)
    expect(history[0].status).toBe('degraded')
    expect(history[0].cacheFailures).toBe(7)
    expect(history[0].incidents).toHaveLength(5)
  })

  it('trims history to maxDays sorted ascending', () => {
    let history: HealthHistoryDay[] = []
    for (let day = 1; day <= 35; day++) {
      const dd = String(day <= 30 ? day : day - 30).padStart(2, '0')
      const mm = day <= 30 ? '11' : '12'
      history = mergeHealthHistoryDay(
        history,
        makeHealth({ checkedAt: `2026-${mm}-${dd}T10:00:00.000Z` }),
        30,
      )
    }
    expect(history).toHaveLength(30)
    expect(history[0].date).toBe('2026-11-06')
    expect(history[29].date).toBe('2026-12-05')
  })
})

describe('buildHealthStatusBars', () => {
  it('returns exactly 30 chronological days and seeds today from latest when history is empty', () => {
    const now = new Date('2026-12-07T12:00:00.000Z')
    const bars = buildHealthStatusBars([], makeHealth({ checkedAt: '2026-12-07T08:00:00.000Z' }), 30, now)
    expect(bars).toHaveLength(30)
    expect(bars[0].date).toBe('2026-11-08')
    expect(bars[0].status).toBe('unknown')
    expect(bars[29].date).toBe('2026-12-07')
    expect(bars[29].status).toBe('operational')
  })
})

describe('buildPipelineStatusBars', () => {
  it('maps published, draft-only, missing past day, and today-without-post cleanly', () => {
    const now = new Date('2026-12-07T10:00:00.000Z')
    const bars = buildPipelineStatusBars(
      [
        { created_at: '2026-12-06T06:00:00.000Z', status: 'published', title: 'Sonntags-Post' },
        { created_at: '2026-12-05T06:00:00.000Z', status: 'draft', title: 'Entwurf' },
      ],
      4,
      now,
    )
    expect(bars.map((b) => [b.date, b.status])).toEqual([
      ['2026-12-04', 'down'],
      ['2026-12-05', 'degraded'],
      ['2026-12-06', 'operational'],
      ['2026-12-07', 'unknown'],
    ])
    expect(bars[2].details).toEqual(['Sonntags-Post'])
  })
})

describe('computeUptimePercent', () => {
  it('ignores unknown days and computes rounded uptime percentage', () => {
    expect(computeUptimePercent([{ date: '2026-12-07', status: 'unknown' }])).toBeNull()
    expect(
      computeUptimePercent([
        { date: '2026-12-04', status: 'unknown' },
        { date: '2026-12-05', status: 'operational' },
        { date: '2026-12-06', status: 'operational' },
        { date: '2026-12-07', status: 'down' },
      ]),
    ).toBe(66.7)
  })
})
