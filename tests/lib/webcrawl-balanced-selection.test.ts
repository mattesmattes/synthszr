import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  rpcQueue: [] as Array<{ data: unknown[] | null; error: unknown }>,
  rpcResult: { data: [] as unknown[] | null, error: null as unknown },
  rpcCalls: [] as Array<{ fn: string; params: Record<string, unknown> }>,
  simpleRows: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: vi.fn(async (fn: string, params: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, params })
      return state.rpcQueue.length > 0 ? state.rpcQueue.shift()! : state.rpcResult
    }),
    from: vi.fn((table: string) => {
      if (table !== 'news_queue') {
        throw new Error(`Unexpected table in offline test: ${table}`)
      }
      let rows = [...state.simpleRows]
      const chain: Record<string, unknown> = {}
      chain.select = vi.fn(() => chain)
      chain.eq = vi.fn((col: string, val: unknown) => {
        rows = rows.filter((r) => r[col] === val)
        return chain
      })
      chain.gt = vi.fn((col: string, val: string) => {
        rows = rows.filter((r) => typeof r[col] === 'string' && Date.parse(r[col] as string) > Date.parse(val))
        return chain
      })
      chain.order = vi.fn((col: string, opts?: { ascending?: boolean }) => {
        const dir = opts?.ascending === false ? -1 : 1
        rows = [...rows].sort((a, b) => (Number(a[col] ?? 0) - Number(b[col] ?? 0)) * dir)
        return chain
      })
      chain.limit = vi.fn((n: number) => {
        rows = rows.slice(0, n)
        return chain
      })
      chain.then = (resolve: (value: unknown) => void) => resolve({ data: rows, error: null, count: rows.length })
      return chain
    }),
  }),
}))

import { getBalancedSelection } from '@/lib/news-queue/service'

const PREV_MIGRATION = 'supabase/migrations/20261222100000_rolling_window_balanced_selection.sql'
const NEXT_MIGRATION = 'supabase/migrations/20261222120000_include_webcrawl_in_balanced_selection.sql'

function stripSqlComments(sql: string): string {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .trim()
}

interface SyntheticRow {
  id: string
  title: string
  source_identifier: string
  source_display_name: string
  source_type: 'webcrawl' | 'newsletter' | 'article' | null
  status: 'pending' | 'selected' | 'used' | 'skipped' | 'expired'
  total_score: number
  queued_at: string
  email_received_at: string | null
  expires_at: string
}

/**
 * Referenzmodell der PL/pgSQL-Funktion `public.get_balanced_queue_selection`
 * aus 20261222120000_include_webcrawl_in_balanced_selection.sql.
 */
function runSelectionModel(
  rows: SyntheticRow[],
  opts: { maxItems: number; targetSourceLimit: number; nowIso: string },
) {
  const nowMs = Date.parse(opts.nowIso)
  const freshCutoffMs = nowMs - 24 * 3600 * 1000
  const maxPerSource = Math.max(1, Math.floor(opts.maxItems * opts.targetSourceLimit))

  const boostedScore = (r: SyntheticRow): number => {
    const refMs = Date.parse(r.email_received_at ?? r.queued_at)
    const ageSec = Math.max((nowMs - refMs) / 1000, 0)
    const penalty = Math.min(ageSec / 172800, 1) * 0.2
    return r.total_score * (1 - penalty)
  }

  const ordered = rows
    .filter((r) => r.status === 'pending' && Date.parse(r.expires_at) > nowMs)
    .sort((a, b) => {
      const aBacklog = Date.parse(a.queued_at) < freshCutoffMs ? 1 : 0
      const bBacklog = Date.parse(b.queued_at) < freshCutoffMs ? 1 : 0
      if (aBacklog !== bBacklog) return aBacklog - bBacklog
      return boostedScore(b) - boostedScore(a)
    })

  const sourceCounts = new Map<string, number>()
  const selected: Array<{
    id: string
    title: string
    source_identifier: string
    source_display_name: string
    total_score: number
    selection_rank: number
  }> = []

  for (const item of ordered) {
    const count = sourceCounts.get(item.source_identifier) ?? 0
    if (count >= maxPerSource) continue
    sourceCounts.set(item.source_identifier, count + 1)
    selected.push({
      id: item.id,
      title: item.title,
      source_identifier: item.source_identifier,
      source_display_name: item.source_display_name,
      total_score: item.total_score,
      selection_rank: selected.length + 1,
    })
    if (selected.length >= opts.maxItems) break
  }

  return selected
}

describe('SQL migration 20261222120000_include_webcrawl_in_balanced_selection', () => {
  it('entfernt exakt den webcrawl-Filter samt ungenutztem daily_repo-Join', () => {
    const prevSql = stripSqlComments(readFileSync(PREV_MIGRATION, 'utf-8'))
    const nextSql = stripSqlComments(readFileSync(NEXT_MIGRATION, 'utf-8'))

    expect(nextSql.toLowerCase()).not.toContain("source_type != 'webcrawl'")
    expect(nextSql.toLowerCase()).not.toContain('daily_repo')

    const expectedFromPrev = prevSql
      .split('\n')
      .filter(
        (line) =>
          line.trim() !== 'LEFT JOIN public.daily_repo dr ON q.daily_repo_id = dr.id' &&
          line.trim() !== "AND (dr.source_type IS NULL OR dr.source_type != 'webcrawl')",
      )
      .join('\n')

    expect(nextSql).toBe(expectedFromPrev)
  })

  it('erhält search_path, 24h-Fenster, Recency-Clamping, Status-/Ablauf-Filter und Source-Cap', () => {
    const nextSql = stripSqlComments(readFileSync(NEXT_MIGRATION, 'utf-8'))

    expect(nextSql).toContain('SET search_path = pg_catalog, public')
    expect(nextSql).toContain("INTERVAL '24 hours'")
    expect(nextSql).toContain('q.queued_at < fresh_cutoff')
    expect(nextSql).toContain('GREATEST(EXTRACT(EPOCH FROM (NOW() - COALESCE(q.email_received_at, q.queued_at))), 0.0)')
    expect(nextSql).toContain("WHERE q.status = 'pending'")
    expect(nextSql).toContain('AND q.expires_at > NOW()')
    expect(nextSql).toContain('IF current_source_count >= max_per_source THEN')
  })
})

describe('balanced selection behavior (webcrawl + non-webcrawl)', () => {
  const nowIso = '2026-12-22T12:00:00Z'
  const hoursAgo = (h: number) => new Date(Date.parse(nowIso) - h * 3600 * 1000).toISOString()
  const hoursAhead = (h: number) => new Date(Date.parse(nowIso) + h * 3600 * 1000).toISOString()

  it('wählt frische webcrawl-Items gleichberechtigt neben newsletter, article und Techmeme aus', () => {
    const rows: SyntheticRow[] = [
      {
        id: 'wc-1',
        title: 'Anthropic publishes new coding benchmark analysis',
        source_identifier: 'anthropic.com',
        source_display_name: 'Anthropic News',
        source_type: 'webcrawl',
        status: 'pending',
        total_score: 9.6,
        queued_at: hoursAgo(2),
        email_received_at: hoursAgo(2),
        expires_at: hoursAhead(24),
      },
      {
        id: 'nl-1',
        title: 'Newsletter covers enterprise inference price drop',
        source_identifier: 'news@example.com',
        source_display_name: 'Example Newsletter',
        source_type: 'newsletter',
        status: 'pending',
        total_score: 9.2,
        queued_at: hoursAgo(3),
        email_received_at: null,
        expires_at: hoursAhead(24),
      },
      {
        id: 'tm-1',
        title: 'OpenAI releases major API update for realtime models',
        source_identifier: 'techcrunch.com',
        source_display_name: 'TechCrunch',
        source_type: null,
        status: 'pending',
        total_score: 9.9,
        queued_at: hoursAgo(1),
        email_received_at: hoursAgo(2),
        expires_at: hoursAhead(24),
      },
      {
        id: 'art-1',
        title: 'Manual analysis on sovereign European compute',
        source_identifier: 'manual.example',
        source_display_name: 'Manual',
        source_type: 'article',
        status: 'pending',
        total_score: 8.8,
        queued_at: hoursAgo(4),
        email_received_at: null,
        expires_at: hoursAhead(24),
      },
    ]

    const result = runSelectionModel(rows, { maxItems: 4, targetSourceLimit: 1.0, nowIso })
    expect(result.map((r) => r.id)).toEqual(['tm-1', 'wc-1', 'nl-1', 'art-1'])
  })

  it('hält 24h-Fenster, Status-/Ablauf-Filter, Future-Timestamp-Clamping und Source-Cap ein', () => {
    const rows: SyntheticRow[] = [
      // Frisches webcrawl-Item schlägt >24h altes Newsletter-Item
      {
        id: 'wc-fresh',
        title: 'Fresh webcrawl report on GPU supply chains',
        source_identifier: 'openai.com',
        source_display_name: 'OpenAI',
        source_type: 'webcrawl',
        status: 'pending',
        total_score: 7.0,
        queued_at: hoursAgo(6),
        email_received_at: hoursAgo(6),
        expires_at: hoursAhead(12),
      },
      // Altes webcrawl-Item fällt ins Backlog hinter frische Nicht-WebCrawl-Items
      {
        id: 'wc-backlog',
        title: 'Backlog webcrawl benchmark deep dive',
        source_identifier: 'epoch.ai',
        source_display_name: 'Epoch AI',
        source_type: 'webcrawl',
        status: 'pending',
        total_score: 12.0,
        queued_at: hoursAgo(25),
        email_received_at: hoursAgo(25),
        expires_at: hoursAhead(12),
      },
      // Altes Newsletter-Item (Backlog)
      {
        id: 'nl-backlog',
        title: 'Backlog newsletter commentary on AI chips',
        source_identifier: 'old@example.com',
        source_display_name: 'Old NL',
        source_type: 'newsletter',
        status: 'pending',
        total_score: 11.0,
        queued_at: hoursAgo(26),
        email_received_at: null,
        expires_at: hoursAhead(12),
      },
      // Zukunfts-email_received_at wird auf 0 geclampt (kein Score-Boost über 10.0)
      {
        id: 'nl-future',
        title: 'Newsletter with slightly ahead clock timestamp',
        source_identifier: 'clock@example.com',
        source_display_name: 'Clock NL',
        source_type: 'newsletter',
        status: 'pending',
        total_score: 8.0,
        queued_at: hoursAgo(1),
        email_received_at: hoursAhead(24),
        expires_at: hoursAhead(12),
      },
      // Zweites Item derselben Quelle openai.com (soll durch max_per_source = 1 geblockt werden)
      {
        id: 'wc-cap-blocked',
        title: 'Second fresh post from same webcrawl domain',
        source_identifier: 'openai.com',
        source_display_name: 'OpenAI',
        source_type: 'webcrawl',
        status: 'pending',
        total_score: 6.5,
        queued_at: hoursAgo(1),
        email_received_at: hoursAgo(1),
        expires_at: hoursAhead(12),
      },
      // Abgelaufenes und nicht-pending Item dürfen nie erscheinen
      {
        id: 'wc-expired',
        title: 'Expired webcrawl announcement should be ignored',
        source_identifier: 'expired.example',
        source_display_name: 'Expired',
        source_type: 'webcrawl',
        status: 'pending',
        total_score: 15.0,
        queued_at: hoursAgo(1),
        email_received_at: null,
        expires_at: hoursAgo(1),
      },
      {
        id: 'nl-selected',
        title: 'Already selected newsletter item should be ignored',
        source_identifier: 'selected.example',
        source_display_name: 'Selected',
        source_type: 'newsletter',
        status: 'selected',
        total_score: 15.0,
        queued_at: hoursAgo(1),
        email_received_at: null,
        expires_at: hoursAhead(12),
      },
      // Frisches Nicht-WebCrawl mit 8.01 schlägt nl-future (8.0 auf 0 geclampt)
      {
        id: 'art-fresh-higher',
        title: 'Fresh article slightly above future-clock item',
        source_identifier: 'fresh.example',
        source_display_name: 'Fresh',
        source_type: 'article',
        status: 'pending',
        total_score: 8.05,
        queued_at: hoursAgo(0.1),
        email_received_at: null,
        expires_at: hoursAhead(12),
      },
    ]

    const result = runSelectionModel(rows, { maxItems: 5, targetSourceLimit: 0.3, nowIso })
    expect(result.map((r) => r.id)).toEqual([
      'art-fresh-higher',
      'nl-future',
      'wc-fresh',
      'wc-backlog',
      'nl-backlog',
    ])
  })
})

describe('getBalancedSelection service integration (offline mock)', () => {
  beforeEach(() => {
    state.rpcCalls = []
    state.rpcQueue = []
    state.rpcResult = { data: [], error: null }
    state.simpleRows = []
  })

  it('filtert Junk-Titel sowohl bei WebCrawl- als auch bei Nicht-WebCrawl-Ergebnissen und lädt nach', async () => {
    state.rpcQueue = [
      {
        data: [
          {
            id: 'wc-junk',
            title: 'Access Denied',
            source_identifier: 'blocked.example',
            source_display_name: 'Blocked',
            total_score: 9.9,
            selection_rank: 1,
          },
          {
            id: 'nl-junk',
            title: 'Subscribe to Continue Reading',
            source_identifier: 'paywall@example.com',
            source_display_name: 'Paywall NL',
            total_score: 9.7,
            selection_rank: 2,
          },
        ],
        error: null,
      },
      {
        data: [
          {
            id: 'wc-junk',
            title: 'Access Denied',
            source_identifier: 'blocked.example',
            source_display_name: 'Blocked',
            total_score: 9.9,
            selection_rank: 1,
          },
          {
            id: 'nl-junk',
            title: 'Subscribe to Continue Reading',
            source_identifier: 'paywall@example.com',
            source_display_name: 'Paywall NL',
            total_score: 9.7,
            selection_rank: 2,
          },
          {
            id: 'wc-valid',
            title: 'DeepMind publishes new reasoning evaluation suite',
            source_identifier: 'deepmind.google',
            source_display_name: 'DeepMind',
            total_score: 9.5,
            selection_rank: 3,
          },
          {
            id: 'nl-valid',
            title: 'European cloud providers expand GPU capacity',
            source_identifier: 'nl@example.com',
            source_display_name: 'EU NL',
            total_score: 9.1,
            selection_rank: 4,
          },
        ],
        error: null,
      },
    ]

    const items = await getBalancedSelection(2)
    expect(items.map((i) => i.id)).toEqual(['wc-valid', 'nl-valid'])
    expect(state.rpcCalls).toEqual([
      { fn: 'get_balanced_queue_selection', params: { max_items: 2, target_source_limit: 1.0 } },
      { fn: 'get_balanced_queue_selection', params: { max_items: 6, target_source_limit: 1.0 } },
    ])
  })

  it('fällt bei RPC-Fehler auf getSimpleSelection zurück und behält WebCrawl- + Nicht-WebCrawl-Items', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000).toISOString()
    state.rpcResult = { data: null, error: { message: 'rpc unavailable' } }
    state.simpleRows = [
      {
        id: 'wc-1',
        title: 'Mistral releases updated coding benchmark results',
        source_identifier: 'mistral.ai',
        source_display_name: 'Mistral AI',
        total_score: 9.8,
        status: 'pending',
        expires_at: future,
      },
      {
        id: 'nl-1',
        title: 'Weekly briefing on enterprise agent deployments',
        source_identifier: 'briefing@example.com',
        source_display_name: 'Weekly Briefing',
        total_score: 9.2,
        status: 'pending',
        expires_at: future,
      },
      {
        id: 'wc-junk',
        title: 'Just a moment...',
        source_identifier: 'cf.example',
        source_display_name: 'CF',
        total_score: 10.0,
        status: 'pending',
        expires_at: future,
      },
    ]

    const items = await getBalancedSelection(3)
    expect(items.map((i) => i.id)).toEqual(['wc-1', 'nl-1'])
  })
})
