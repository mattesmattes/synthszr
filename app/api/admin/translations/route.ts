import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'
import { queueTranslations } from '@/lib/translations/queue'
import { parseIntParam } from '@/lib/validation/query-params'

/**
 * GET /api/admin/translations
 * Returns translation statistics and queue items
 */
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status') || 'all'
    const language = searchParams.get('language')
    const limit = parseIntParam(searchParams.get('limit'), 50, 1, 500)
    const offset = parseIntParam(searchParams.get('offset'), 0, 0)

    const supabase = createAdminClient()

    // Get queue statistics — SEITENWEISE laden.
    //
    // PROD-BEFUND 2026-08-21: ohne range() kappt PostgREST die Antwort still bei
    // 1000 Zeilen — kein Fehler, kein Log. Bei 1017 Zeilen in translation_queue
    // waren in den ersten 1000 nur completed und cancelled; die zwei pending
    // Eintraege (die JUENGSTEN) fielen heraus. stats.pending war damit 0, und
    // weil der Knopf "Queue verarbeiten" als disabled={!stats.pending} haengt,
    // liess sich die Warteschlange von Hand nicht mehr anstossen — waehrend die
    // Liste darunter die pending-Eintraege korrekt zeigte, weil sie paginiert.
    // Dasselbe Cap traf am 2026-08-19 den Newsletter-Versand.
    // Run stats pagination, page query, and both global counts in parallel
    const PAGE = 1000
    const fetchStatsRows = async () => {
      const allQueueItems: Array<{ status: string; target_language: string }> = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('translation_queue')
          .select('status, target_language')
          .range(from, from + PAGE - 1)
        if (error) {
          console.error('[Translations] Stats fetch error:', error.message)
          break
        }
        const page = (data ?? []) as Array<{ status: string; target_language: string }>
        allQueueItems.push(...page)
        if (page.length < PAGE) break
      }
      return allQueueItems
    }

    let query = supabase
      .from('translation_queue')
      .select('*')
      .order('priority', { ascending: false })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)

    if (status !== 'all') {
      query = query.eq('status', status)
    }

    if (language) {
      query = query.eq('target_language', language)
    }

    const [
      allQueueItems,
      { data: queueItems, error: queueError },
      { count: translationsCount },
      { count: manualCount },
    ] = await Promise.all([
      fetchStatsRows(),
      query,
      supabase
        .from('content_translations')
        .select('*', { count: 'exact', head: true })
        .eq('translation_status', 'completed'),
      supabase
        .from('content_translations')
        .select('*', { count: 'exact', head: true })
        .eq('is_manually_edited', true),
    ])

    const stats = {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      byLanguage: {} as Record<string, { pending: number; completed: number; failed: number }>,
    }

    allQueueItems?.forEach(item => {
      const s = item.status as keyof typeof stats
      if (s in stats && typeof stats[s] === 'number') {
        (stats[s] as number)++
      }

      // By language stats
      if (!stats.byLanguage[item.target_language]) {
        stats.byLanguage[item.target_language] = { pending: 0, completed: 0, failed: 0 }
      }
      if (item.status === 'pending' || item.status === 'processing') {
        stats.byLanguage[item.target_language].pending++
      } else if (item.status === 'completed') {
        stats.byLanguage[item.target_language].completed++
      } else if (item.status === 'failed') {
        stats.byLanguage[item.target_language].failed++
      }
    })

    if (queueError) {
      console.error('[Translations] Queue fetch error:', queueError)
    }

    // Batch-enrich queue items with content titles (at most 2 .in() queries instead of N+1)
    type ContentRef = { id: string; title: string | null; slug: string | null }
    const postIds = [...new Set(
      (queueItems || [])
        .filter((i) => i.content_type === 'generated_post' && i.content_id)
        .map((i) => i.content_id as string)
    )]
    const pageIds = [...new Set(
      (queueItems || [])
        .filter((i) => i.content_type === 'static_page' && i.content_id)
        .map((i) => i.content_id as string)
    )]

    const [postsRes, pagesRes] = await Promise.all([
      postIds.length > 0
        ? supabase.from('generated_posts').select('id, title, slug').in('id', postIds)
        : Promise.resolve({ data: [] as ContentRef[] }),
      pageIds.length > 0
        ? supabase.from('static_pages').select('id, title, slug').in('id', pageIds)
        : Promise.resolve({ data: [] as ContentRef[] }),
    ])

    const postsMap = new Map<string, ContentRef>((postsRes.data ?? []).map((p: ContentRef) => [p.id, p]))
    const pagesMap = new Map<string, ContentRef>((pagesRes.data ?? []).map((p: ContentRef) => [p.id, p]))

    const enrichedItems = (queueItems || []).map((item) => {
      if (item.content_type === 'generated_post' && item.content_id) {
        return { ...item, generated_posts: postsMap.get(item.content_id) ?? null }
      }
      if (item.content_type === 'static_page' && item.content_id) {
        return { ...item, static_pages: pagesMap.get(item.content_id) ?? null }
      }
      return item
    })

    return NextResponse.json({
      stats,
      queueItems: enrichedItems,
      translationsCount: translationsCount || 0,
      manuallyEditedCount: manualCount || 0,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/admin/translations
 * Actions on translations (retry, cancel, etc.)
 */
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { action, queue_item_id, translation_id } = body

    const supabase = createAdminClient()

    if (action === 'retry' && queue_item_id) {
      // Reset failed or cancelled item to pending
      const { data, error } = await supabase
        .from('translation_queue')
        .update({
          status: 'pending',
          attempts: 0,
          last_error: null,
          started_at: null,
          completed_at: null,
        })
        .eq('id', queue_item_id)
        .in('status', ['failed', 'cancelled'])
        .select('id')

      if (error) {
        console.error('[Translations] Retry error:', error)
        return NextResponse.json({ error: 'Failed to retry item', details: error.message }, { status: 500 })
      }

      if (!data || data.length === 0) {
        return NextResponse.json({ error: 'Item not found or not in retryable status' }, { status: 404 })
      }

      console.log(`[Translations] Item ${queue_item_id} reset to pending`)
      return NextResponse.json({ message: 'Item queued for retry', updated: true })
    }

    if (action === 'cancel' && queue_item_id) {
      const { error } = await supabase
        .from('translation_queue')
        .update({ status: 'cancelled' })
        .eq('id', queue_item_id)
        .in('status', ['pending', 'processing'])

      if (error) {
        return NextResponse.json({ error: 'Failed to cancel item' }, { status: 500 })
      }

      return NextResponse.json({ message: 'Item cancelled' })
    }

    if (action === 'process') {
      // Trigger queue processing, forwarding admin session cookie / bearer auth
      const forwardHeaders: Record<string, string> = {}
      const cookie = request.headers.get('cookie')
      const authorization = request.headers.get('authorization')
      if (cookie) forwardHeaders.cookie = cookie
      if (authorization) forwardHeaders.authorization = authorization

      const res = await fetch(new URL('/api/admin/translations/process-queue', request.url).toString(), {
        method: 'POST',
        headers: forwardHeaders,
      })
      const data = await res.json().catch(() => ({ error: 'Invalid response from process-queue' }))
      return NextResponse.json(data, { status: res.status })
    }

    if (action === 'retry-all-failed') {
      // Reset all failed items to pending
      const { data, error } = await supabase
        .from('translation_queue')
        .update({
          status: 'pending',
          attempts: 0,
          last_error: null,
          started_at: null,
          completed_at: null,
        })
        .eq('status', 'failed')
        .select('id')

      if (error) {
        return NextResponse.json({ error: 'Failed to retry items' }, { status: 500 })
      }

      return NextResponse.json({ message: `${data?.length || 0} items queued for retry`, count: data?.length || 0 })
    }

    if (action === 'retry-all-cancelled') {
      // Reset all cancelled items to pending
      const { data, error } = await supabase
        .from('translation_queue')
        .update({
          status: 'pending',
          attempts: 0,
          last_error: null,
          started_at: null,
          completed_at: null,
        })
        .eq('status', 'cancelled')
        .select('id')

      if (error) {
        return NextResponse.json({ error: 'Failed to retry cancelled items' }, { status: 500 })
      }

      console.log(`[Translations] Reset ${data?.length || 0} cancelled items to pending`)
      return NextResponse.json({ message: `${data?.length || 0} cancelled items queued for retry`, count: data?.length || 0 })
    }

    if (action === 'cleanup-orphans') {
      // Find and delete queue items that reference non-existent posts/pages
      let deletedCount = 0

      // Get all queue items with generated_post references
      const { data: postItems } = await supabase
        .from('translation_queue')
        .select('id, content_id')
        .eq('content_type', 'generated_post')
        .not('content_id', 'is', null)

      if (postItems && postItems.length > 0) {
        // Get all existing post IDs
        const { data: existingPosts } = await supabase
          .from('generated_posts')
          .select('id')

        const existingPostIds = new Set(existingPosts?.map(p => p.id) || [])

        // Find orphaned items
        const orphanedPostItemIds = postItems
          .filter(item => !existingPostIds.has(item.content_id))
          .map(item => item.id)

        if (orphanedPostItemIds.length > 0) {
          await supabase
            .from('translation_queue')
            .delete()
            .in('id', orphanedPostItemIds)
          deletedCount += orphanedPostItemIds.length
        }
      }

      // Get all queue items with static_page references
      const { data: pageItems } = await supabase
        .from('translation_queue')
        .select('id, content_id')
        .eq('content_type', 'static_page')
        .not('content_id', 'is', null)

      if (pageItems && pageItems.length > 0) {
        // Get all existing page IDs
        const { data: existingPages } = await supabase
          .from('static_pages')
          .select('id')

        const existingPageIds = new Set(existingPages?.map(p => p.id) || [])

        // Find orphaned items
        const orphanedPageItemIds = pageItems
          .filter(item => !existingPageIds.has(item.content_id))
          .map(item => item.id)

        if (orphanedPageItemIds.length > 0) {
          await supabase
            .from('translation_queue')
            .delete()
            .in('id', orphanedPageItemIds)
          deletedCount += orphanedPageItemIds.length
        }
      }

      return NextResponse.json({
        message: `${deletedCount} orphaned queue items deleted`,
        count: deletedCount,
      })
    }

    if (action === 'trigger' && body.content_id) {
      // Manually trigger translations for a content item (even if already published)
      const contentType = body.content_type || 'generated_post'
      const priority = body.priority || 10
      const force = body.force || false

      const result = await queueTranslations(contentType, body.content_id, priority, force)

      if (result.error) {
        return NextResponse.json({ error: result.error }, { status: 500 })
      }

      return NextResponse.json({
        message: `Queued ${result.queued} translations`,
        ...result,
      })
    }

    if (action === 'delete' && queue_item_id) {
      // Delete a queue item (and optionally its translation)
      const { data: queueItem } = await supabase
        .from('translation_queue')
        .select('content_id, content_type, target_language')
        .eq('id', queue_item_id)
        .single()

      if (!queueItem) {
        return NextResponse.json({ error: 'Queue item not found' }, { status: 404 })
      }

      // Delete associated translation if exists
      if (queueItem.content_id) {
        await supabase
          .from('content_translations')
          .delete()
          .eq('content_id', queueItem.content_id)
          .eq('content_type', queueItem.content_type)
          .eq('language', queueItem.target_language)
      }

      // Delete the queue item
      const { error } = await supabase
        .from('translation_queue')
        .delete()
        .eq('id', queue_item_id)

      if (error) {
        return NextResponse.json({ error: 'Failed to delete item' }, { status: 500 })
      }

      console.log(`[Translations] Deleted queue item ${queue_item_id}`)
      return NextResponse.json({ message: 'Item deleted' })
    }

    if (action === 'retry-items' || action === 'cancel-items' || action === 'delete-items') {
      const rawIds: unknown = body.ids
      const ids = Array.isArray(rawIds)
        ? [...new Set(rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
        : []
      if (ids.length === 0) {
        return NextResponse.json({ error: 'Keine gültigen IDs angegeben' }, { status: 400 })
      }
      const IN_CHUNK = 200

      if (action === 'retry-items') {
        let count = 0
        for (let i = 0; i < ids.length; i += IN_CHUNK) {
          const chunk = ids.slice(i, i + IN_CHUNK)
          const { data, error } = await supabase
            .from('translation_queue')
            .update({
              status: 'pending',
              attempts: 0,
              last_error: null,
              started_at: null,
              completed_at: null,
            })
            .in('id', chunk)
            .in('status', ['failed', 'cancelled'])
            .select('id')
          if (error) {
            return NextResponse.json({ error: 'Failed to retry items', details: error.message }, { status: 500 })
          }
          count += data?.length || 0
        }
        return NextResponse.json({ message: `${count} items queued for retry`, count })
      }

      if (action === 'cancel-items') {
        let count = 0
        for (let i = 0; i < ids.length; i += IN_CHUNK) {
          const chunk = ids.slice(i, i + IN_CHUNK)
          const { data, error } = await supabase
            .from('translation_queue')
            .update({ status: 'cancelled' })
            .in('id', chunk)
            .in('status', ['pending', 'processing'])
            .select('id')
          if (error) {
            return NextResponse.json({ error: 'Failed to cancel items', details: error.message }, { status: 500 })
          }
          count += data?.length || 0
        }
        return NextResponse.json({ message: `${count} items cancelled`, count })
      }

      // action === 'delete-items'
      const deletedIds: string[] = []
      for (let i = 0; i < ids.length; i += IN_CHUNK) {
        const chunk = ids.slice(i, i + IN_CHUNK)
        const { data: queueItems, error: fetchError } = await supabase
          .from('translation_queue')
          .select('id, content_id, content_type, target_language')
          .in('id', chunk)
          .in('status', ['completed', 'failed', 'cancelled'])
        if (fetchError) {
          return NextResponse.json({ error: 'Failed to fetch items', details: fetchError.message }, { status: 500 })
        }
        const itemsWithContent = (queueItems || []).filter((q) => Boolean(q.content_id))
        if (itemsWithContent.length > 0) {
          await Promise.all(
            itemsWithContent.map((q) =>
              supabase
                .from('content_translations')
                .delete()
                .eq('content_id', q.content_id)
                .eq('content_type', q.content_type)
                .eq('language', q.target_language),
            ),
          )
        }
        for (const q of queueItems || []) {
          deletedIds.push(q.id)
        }
      }

      for (let i = 0; i < deletedIds.length; i += IN_CHUNK) {
        const chunk = deletedIds.slice(i, i + IN_CHUNK)
        const { error: delError } = await supabase
          .from('translation_queue')
          .delete()
          .in('id', chunk)
        if (delError) {
          return NextResponse.json({ error: 'Failed to delete items', details: delError.message }, { status: 500 })
        }
      }

      return NextResponse.json({ message: `${deletedIds.length} items deleted`, count: deletedIds.length })
    }

    if (action === 'toggle_manual' && translation_id) {
      // Toggle is_manually_edited flag
      const { data: current } = await supabase
        .from('content_translations')
        .select('is_manually_edited')
        .eq('id', translation_id)
        .single()

      const { error } = await supabase
        .from('content_translations')
        .update({ is_manually_edited: !current?.is_manually_edited })
        .eq('id', translation_id)

      if (error) {
        return NextResponse.json({ error: 'Failed to toggle manual flag' }, { status: 500 })
      }

      return NextResponse.json({ message: 'Manual flag toggled' })
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
