/**
 * News Queue API
 * GET: List queue items and statistics
 * POST: Add items to queue
 * PATCH: Update item status/scores
 */

import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import {
  addToQueue,
  getSourceDistribution,
  getSelectableItems,
  getBalancedSelection,
  selectItemsForArticle,
  markItemsAsUsed,
  skipItems,
  expireOldItems,
  getQueueStats,
  updateScores,
  queueFromDailyRepo,
  clearPendingQueue,
  resetSelectedToPending
} from '@/lib/news-queue/service'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseIntParam } from '@/lib/validation/query-params'
import { readStatusSnapshot, recordQueueEvents } from '@/lib/news-queue/events'
import { rescorePendingItems } from '@/lib/synthesis/pipeline'

export const maxDuration = 300

// GET: List queue items, stats, or distribution
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const action = searchParams.get('action') || 'list'

  try {
    switch (action) {
      case 'stats': {
        const stats = await getQueueStats()
        return NextResponse.json(stats)
      }

      case 'distribution': {
        const distribution = await getSourceDistribution()
        return NextResponse.json(distribution)
      }

      case 'selectable': {
        const items = await getSelectableItems()
        return NextResponse.json(items)
      }

      case 'balanced': {
        const maxItems = parseIntParam(searchParams.get('max'), 10, 1, 100)
        const selection = await getBalancedSelection(maxItems)
        return NextResponse.json(selection)
      }

      case 'debug': {
        // Full diagnostic info for debugging queue issues
        const supabase = createAdminClient()

        // Count by status
        const { data: statusCounts } = await supabase
          .from('news_queue')
          .select('status')

        const byStatus: Record<string, number> = {}
        for (const item of statusCounts || []) {
          byStatus[item.status] = (byStatus[item.status] || 0) + 1
        }

        // Count pending items by expiration
        const now = new Date().toISOString()
        const { count: pendingNotExpired } = await supabase
          .from('news_queue')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending')
          .gt('expires_at', now)

        const { count: pendingExpired } = await supabase
          .from('news_queue')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending')
          .lte('expires_at', now)

        // Get source distribution for pending items
        const { data: pendingItems } = await supabase
          .from('news_queue')
          .select('source_identifier')
          .eq('status', 'pending')
          .gt('expires_at', now)

        const sourceDistribution: Record<string, number> = {}
        for (const item of pendingItems || []) {
          sourceDistribution[item.source_identifier] = (sourceDistribution[item.source_identifier] || 0) + 1
        }

        // Test balanced selection
        const maxItems = parseIntParam(searchParams.get('max'), 20, 1, 100)
        const balancedSelection = await getBalancedSelection(maxItems)

        return NextResponse.json({
          counts: {
            byStatus,
            pendingNotExpired,
            pendingExpired,
            sourceDistribution
          },
          balancedSelection: {
            requested: maxItems,
            returned: balancedSelection.length,
            items: balancedSelection.map(i => ({
              title: i.title?.slice(0, 50),
              source: i.source_identifier,
              score: i.total_score
            }))
          },
          timestamp: now
        })
      }

      case 'get-content': {
        // Fetch content from daily_repo for a queue item that has no content
        const itemId = searchParams.get('id')
        if (!itemId) {
          return NextResponse.json({ error: 'Missing id parameter' }, { status: 400 })
        }

        const supabaseContent = createAdminClient()

        // Get the queue item's daily_repo_id
        const { data: queueItem } = await supabaseContent
          .from('news_queue')
          .select('daily_repo_id, content')
          .eq('id', itemId)
          .single()

        if (!queueItem) {
          return NextResponse.json({ error: 'Item not found' }, { status: 404 })
        }

        // If the queue item already has content, return it
        if (queueItem.content) {
          return NextResponse.json({ content: queueItem.content })
        }

        // Try to fetch content from daily_repo
        if (!queueItem.daily_repo_id) {
          return NextResponse.json({ content: null })
        }

        const { data: repoItem } = await supabaseContent
          .from('daily_repo')
          .select('content')
          .eq('id', queueItem.daily_repo_id)
          .single()

        return NextResponse.json({ content: repoItem?.content || null })
      }

      case 'by-ids': {
        // Security-Stufe 2 (Welle 1c): generische Mehrfach-Abfrage per IDs für
        // app/admin/create-article/page.tsx und app/admin/generated-articles/edit/[id]/page.tsx
        // (ersetzt direkte Browser-Queries `select(...).in('id', ids)[.limit(n)]`).
        const idsParam = searchParams.get('ids')
        if (!idsParam) {
          return NextResponse.json({ error: 'ids required' }, { status: 400 })
        }
        const ids = idsParam.split(',').filter(Boolean)
        const selectParam = searchParams.get('select') || '*'
        const limitParam = searchParams.get('limit')

        const supabaseByIds = createAdminClient()
        let byIdsQuery = supabaseByIds.from('news_queue').select(selectParam).in('id', ids)
        if (limitParam) {
          byIdsQuery = byIdsQuery.limit(parseIntParam(limitParam, ids.length, 1, ids.length))
        }
        const { data, error } = await byIdsQuery
        if (error) {
          return NextResponse.json({ error: error.message }, { status: 500 })
        }
        return NextResponse.json({ items: data })
      }

      case 'list':
      default: {
        const supabase = createAdminClient()
        const adminClient = createAdminClient()
        const status = searchParams.get('status') || 'pending'
        // LIMIT cap raised to 2000 because a single Cron run can now
        // queue ~530 items per day (article + newsletter + webcrawl)
        // and the UI fetches today + yesterday in one shot. Old cap
        // of 500 was cutting off the lower-scored half — typically
        // exactly the webcrawl bucket because article-pipeline items
        // get sub-second-newer queued_at timestamps.
        const limit = parseIntParam(searchParams.get('limit'), 50, 1, 2000)
        const offset = parseIntParam(searchParams.get('offset'), 0, 0)

        // (No time-based auto-reset here — selections persist until used or
        // explicitly deselected; abandoned ones are recycled by the 24h cron.)

        // Build the filter chain in a reusable factory so we can
        // re-run identical queries against different .range() windows
        // (PostgREST hard-caps every response at 1000 rows, so a 2000-
        // row window needs two paginated fetches).
        const fromParamLocal = searchParams.get('from')
        const toParamLocal = searchParams.get('to')
        const isPendingLocal = status === 'pending'
        const buildQuery = (withCount: boolean) => {
          let q = supabase
            .from('news_queue')
            .select(
              '*, daily_repo:daily_repo_id(source_type)',
              withCount ? { count: 'exact' } : undefined,
            )
            .eq('status', status)
          if (isPendingLocal) {
            if (fromParamLocal && toParamLocal) {
              q = q
                .gte('queued_at', fromParamLocal)
                .lt('queued_at', toParamLocal)
                .order('total_score', { ascending: false })
                .order('queued_at', { ascending: false })
            } else {
              const cutoff = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString()
              q = q
                .gt('expires_at', new Date().toISOString())
                .gte('queued_at', cutoff)
                .order('total_score', { ascending: false })
                .order('queued_at', { ascending: false })
            }
          } else {
            q = q.order('total_score', { ascending: false })
          }
          return q
        }

        // Supabase / PostgREST caps any single response at 1000 rows
        // regardless of .range() width. When the requested window
        // exceeds 1000 we page through it server-side and concatenate.
        // Without this, the rolling 3-day window (≥1000 items) silently
        // truncates and the UI looks empty for one of the days.
        const PAGE = 1000
        const upper = offset + limit - 1
        type Row = Awaited<ReturnType<typeof buildQuery>>['data'] extends (infer R)[] | null ? R : never
        let data: Row[] = []
        let count: number | null = null
        let cursor = offset
        while (cursor <= upper) {
          const chunkEnd = Math.min(cursor + PAGE - 1, upper)
          const isFirst = cursor === offset
          const { data: chunk, error, count: c } = await buildQuery(isFirst).range(cursor, chunkEnd)
          if (error) {
            return NextResponse.json({ error: error.message }, { status: 500 })
          }
          if (isFirst) count = c ?? null
          if (!chunk || chunk.length === 0) break
          data = data.concat(chunk as Row[])
          if (chunk.length < chunkEnd - cursor + 1) break
          cursor += PAGE
        }

        // Flag which selected items came from accepting an AI suggestion
        // (vs. manual selection) so the UI can tint them green.
        if (status === 'selected' && data.length > 0) {
          const ids = (data as { id: string }[]).map((r) => r.id)
          const { data: accepted } = await adminClient
            .from('ranking_suggestions')
            .select('queue_item_id')
            .eq('user_action', 'accepted')
            .in('queue_item_id', ids)
          const viaSet = new Set((accepted || []).map((a) => a.queue_item_id))
          for (const r of data as { id: string; via_ranking?: boolean }[]) {
            r.via_ranking = viaSet.has(r.id)
          }
        }

        // Strip full article body from the list payload to save megabytes of transfer
        // while preserving content_length for the client's minContentLength slider
        // (ViewItemDialog already lazy-loads full content via ?action=get-content).
        const compactItems = (data as Array<Record<string, unknown>>).map((row) => {
          const { content, ...rest } = row
          return {
            ...rest,
            content_length: typeof content === 'string' ? content.length : null,
          }
        })

        return NextResponse.json({
          items: compactItems,
          total: count,
          limit,
          offset
        })
      }
    }
  } catch (error) {
    console.error('[NewsQueue API] GET error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

// POST: Add items or perform queue actions
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { action } = body

    switch (action) {
      case 'add': {
        // Add new items to queue
        const { items } = body as {
          items: Array<{
            dailyRepoId?: string
            title: string
            excerpt?: string
            content?: string
            sourceEmail?: string
            sourceUrl?: string
            synthesisScore?: number
            relevanceScore?: number
            uniquenessScore?: number
            sourcePubRate?: number
            contentLength?: number
            metadata?: Record<string, unknown>
          }>
        }

        if (!items || !Array.isArray(items)) {
          return NextResponse.json({ error: 'Items array required' }, { status: 400 })
        }

        const result = await addToQueue(items)
        return NextResponse.json(result)
      }

      case 'add-from-repo': {
        // Add items from daily_repo by IDs
        const { itemIds } = body as { itemIds: string[] }

        if (!itemIds || !Array.isArray(itemIds)) {
          return NextResponse.json({ error: 'itemIds array required' }, { status: 400 })
        }

        const result = await queueFromDailyRepo(itemIds)
        return NextResponse.json(result)
      }

      case 'add-from-synthesis': {
        // Add items from synthesis_candidates with pre-calculated scores
        const { candidates } = body as {
          candidates: Array<{
            source_item_id: string
            title: string
            source_identifier: string
            source_url: string | null
            originality_score: number
            relevance_score: number
          }>
        }

        if (!candidates || !Array.isArray(candidates)) {
          return NextResponse.json({ error: 'candidates array required' }, { status: 400 })
        }

        // Fetch content, email_received_at, and source_type from daily_repo
        const supabase = createAdminClient()
        const sourceItemIds = candidates.map(c => c.source_item_id).filter(Boolean)
        const { data: repoItems } = await supabase
          .from('daily_repo')
          .select('id, content, email_received_at, source_type')
          .in('id', sourceItemIds)

        const repoDataMap = new Map(repoItems?.map(r => [r.id, {
          content: r.content,
          emailReceivedAt: r.email_received_at,
          sourceType: r.source_type
        }]) || [])

        // Map synthesis scores to queue scores
        // originality_score (0-10) -> synthesis_score (0-10)
        // relevance_score (0-10) -> relevance_score (0-10)
        // uniqueness_score calculated separately (default 5)
        // Webcrawl articles: cap all scores at 5 (max total_score = 5.0)
        const WEBCRAWL_SCORE_CAP = 5
        const items = candidates.map(c => {
          const repoData = repoDataMap.get(c.source_item_id)
          const isWebcrawl = repoData?.sourceType === 'webcrawl'
          return {
            dailyRepoId: c.source_item_id,
            title: c.title,
            content: repoData?.content || undefined,
            sourceEmail: c.source_identifier,
            sourceUrl: c.source_url,
            synthesisScore: isWebcrawl ? Math.min(c.originality_score, WEBCRAWL_SCORE_CAP) : c.originality_score,
            relevanceScore: isWebcrawl ? Math.min(c.relevance_score, WEBCRAWL_SCORE_CAP) : c.relevance_score,
            uniquenessScore: isWebcrawl ? Math.min(5, WEBCRAWL_SCORE_CAP) : 5,
            emailReceivedAt: repoData?.emailReceivedAt || null
          }
        })

        const result = await addToQueue(items)
        return NextResponse.json(result)
      }

      case 'select': {
        // Select items for article generation
        const { itemIds } = body as { itemIds: string[] }

        if (!itemIds || !Array.isArray(itemIds)) {
          return NextResponse.json({ error: 'itemIds array required' }, { status: 400 })
        }

        const result = await selectItemsForArticle(itemIds, { actor: 'operator' })
        if (result.error) {
          return NextResponse.json({ error: result.error }, { status: 400 })
        }

        return NextResponse.json({ items: result.items })
      }

      case 'use': {
        // Mark items as used after article generation
        const { itemIds, postId } = body as { itemIds: string[]; postId: string }

        if (!itemIds || !postId) {
          return NextResponse.json({ error: 'itemIds and postId required' }, { status: 400 })
        }

        const result = await markItemsAsUsed(itemIds, postId, { actor: 'operator' })
        if (result.error) {
          return NextResponse.json({ error: result.error, updated: result.updated }, { status: 500 })
        }
        return NextResponse.json({ success: true, updated: result.updated })
      }

      case 'skip': {
        // Skip items with reason
        const { itemIds, reason } = body as { itemIds: string[]; reason: string }

        if (!itemIds || !reason) {
          return NextResponse.json({ error: 'itemIds and reason required' }, { status: 400 })
        }

        await skipItems(itemIds, reason)
        return NextResponse.json({ success: true })
      }

      case 'expire': {
        // Manually trigger expiration
        const expired = await expireOldItems()
        return NextResponse.json({ expired })
      }

      case 'clear': {
        // Clear all pending items from queue
        const cleared = await clearPendingQueue()
        return NextResponse.json({ cleared })
      }

      case 'reset-selected': {
        // Reset selected items back to pending (for unused article generations)
        const reset = await resetSelectedToPending()
        return NextResponse.json({ reset })
      }

      case 'reset-item': {
        // Reset a single item back to pending (when user removes it from a draft post)
        const { itemId, reason, source } = body as { itemId: string; reason?: unknown; source?: unknown }

        if (!itemId) {
          return NextResponse.json({ error: 'itemId required' }, { status: 400 })
        }

        // Eingaben fuer das Event normalisieren statt casten: reason landet in
        // queue_item_events.reason (text), source wird zum Grund. Ein Objekt,
        // eine Zahl oder eine unbekannte Quelle ('foo' → 'foo_remove') hat dort
        // nichts verloren — Unbrauchbares wird zu null, der Reset laeuft wie
        // bisher (alte Aufrufer senden beides nicht).
        const grund = typeof reason === 'string' ? reason : null
        const quelle = source === 'draft' || source === 'queue' ? source : null

        // Use admin client to bypass RLS
        const adminClient = createAdminClient()

        // Vorzustand VOR dem Update lesen: danach steht in der Zeile nur noch
        // 'pending'. BEFUND 2026-10-06: Die Route filtert nicht nach Status,
        // auch ein 'used'-Item landet hier — das Event soll das sichtbar machen.
        // readStatusSnapshot wirft nie (Task 3); ein Lesefehler kostet nur
        // from_status, nicht den Reset.
        const vorher = await readStatusSnapshot(adminClient, [itemId])

        const { data, error } = await adminClient
          .from('news_queue')
          .update({
            status: 'pending',
            selected_at: null
          })
          .eq('id', itemId)
          .select('id, status')

        if (error) {
          console.error('[NewsQueue] reset-item error:', error)
          return NextResponse.json({ error: error.message }, { status: 500 })
        }

        if (!data || data.length === 0) {
          console.warn('[NewsQueue] reset-item: no rows updated for itemId:', itemId)
          return NextResponse.json({ error: 'Item not found' }, { status: 404 })
        }

        // Final Cut festhalten (Betreiber-Vorgabe 2026-10-05: reset-item bekommt
        // reason/source aus der Edit-Seite). Das Event ist die einzige Spur, dass
        // der Betreiber dieses Item SELBST gewaehlt und dann gestrichen hat —
        // edit_history kennt den Vorgang nicht, und ohne Spur saehe die Zeile aus
        // wie nie gewaehlt (schwaechste statt staerkste Negativ-Stufe). Ein
        // genannter reason hat Vorrang; nennt der Aufrufer nur source, wird daraus
        // der Grund ('draft_remove'/'queue_remove'). Erst NACH dem erfolgreichen
        // Update: Bei 500/404 hat sich die Zeile nicht geaendert, ein Event
        // behauptete das Gegenteil.
        await recordQueueEvents(adminClient, [{
          queue_item_id: itemId,
          event: 'remove',
          actor: 'operator',
          from_status: vorher.get(itemId)?.status ?? null,
          to_status: 'pending',
          reason: grund ?? (quelle ? `${quelle}_remove` : null),
        }])

        console.log('[NewsQueue] reset-item success:', data[0])
        return NextResponse.json({ success: true, updated: data[0] })
      }

      case 'reset-items': {
        const { itemIds, reason, source } = body as {
          itemIds?: unknown
          reason?: unknown
          source?: unknown
        }

        if (!Array.isArray(itemIds)) {
          return NextResponse.json({ error: 'itemIds array required' }, { status: 400 })
        }
        const uniqueIds = [
          ...new Set(itemIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)),
        ]
        if (uniqueIds.length === 0) {
          return NextResponse.json({ error: 'itemIds array required' }, { status: 400 })
        }

        const grund = typeof reason === 'string' ? reason : null
        const quelle = source === 'draft' || source === 'queue' ? source : null
        const adminClient = createAdminClient()
        const vorher = await readStatusSnapshot(adminClient, uniqueIds)

        const IN_CHUNK = 200
        const updatedRows: Array<{ id: string; status: string }> = []
        for (let i = 0; i < uniqueIds.length; i += IN_CHUNK) {
          const chunk = uniqueIds.slice(i, i + IN_CHUNK)
          const { data, error } = await adminClient
            .from('news_queue')
            .update({
              status: 'pending',
              selected_at: null,
            })
            .in('id', chunk)
            .select('id, status')

          if (error) {
            console.error('[NewsQueue] reset-items error:', error)
            return NextResponse.json({ error: error.message }, { status: 500 })
          }
          for (const row of (data ?? []) as Array<{ id: string; status: string }>) {
            updatedRows.push(row)
          }
        }

        if (updatedRows.length > 0) {
          await recordQueueEvents(
            adminClient,
            updatedRows.map((row) => ({
              queue_item_id: row.id,
              event: 'remove' as const,
              actor: 'operator' as const,
              from_status: vorher.get(row.id)?.status ?? null,
              to_status: 'pending',
              reason: grund ?? (quelle ? `${quelle}_remove` : null),
            })),
          )
        }

        return NextResponse.json({
          success: true,
          updatedCount: updatedRows.length,
          updatedIds: updatedRows.map((r) => r.id),
        })
      }

      case 'rescore-pending': {
        const { days, onlyUnscored, limit } = body as {
          days?: unknown
          onlyUnscored?: unknown
          limit?: unknown
        }
        const result = await rescorePendingItems({
          days: typeof days === 'number' ? days : undefined,
          onlyUnscored: typeof onlyUnscored === 'boolean' ? onlyUnscored : undefined,
          limit: typeof limit === 'number' ? limit : undefined,
        })
        return NextResponse.json(result)
      }

      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    }
  } catch (error) {
    console.error('[NewsQueue API] POST error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

// PATCH: Update item scores
export async function PATCH(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { itemId, synthesisScore, relevanceScore, uniquenessScore } = body

    if (!itemId) {
      return NextResponse.json({ error: 'itemId required' }, { status: 400 })
    }

    await updateScores(itemId, {
      synthesisScore,
      relevanceScore,
      uniquenessScore
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[NewsQueue API] PATCH error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
