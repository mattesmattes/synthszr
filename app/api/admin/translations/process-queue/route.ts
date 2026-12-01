import { verifyBearerToken } from '@/lib/security/cron-auth'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'
import { translateContent, type TranslationModel } from '@/lib/i18n/translation-service'
import type { LanguageCode, TranslationQueueItem } from '@/lib/types'
import { parseTipTapContent } from '@/lib/utils/safe-json'
import { reinjectGlossaryMarksForTranslation } from '@/lib/glossary/translate'
import { typographicQuotes } from '@/lib/typography/quotes'

export const maxDuration = 300 // 5 minutes per single translation (Pro plan allows up to 300s)

const BATCH_SIZE = 1 // Process one at a time; client loop handles iteration
const MAX_ATTEMPTS = 3
const STUCK_TIMEOUT_MS = 6 * 60 * 1000 // 6 min — reset stuck 'processing' items (slightly > maxDuration=300s)

/**
 * POST /api/admin/translations/process-queue
 * Processes pending translation queue items
 * Supports both session auth (admin UI) and cron auth (scheduled tasks)
 */
export async function POST(request: NextRequest) {
  // Check auth: either session or cron secret
  const session = await getSession()
  const authHeader = request.headers.get('authorization')
  const cronSecretValid = verifyBearerToken(authHeader, process.env.CRON_SECRET)

  if (!session && !cronSecretValid) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    // Always use admin client to bypass RLS (auth already verified above)
    const supabase = createAdminClient()

    // Recover stuck 'processing' items (timed out from previous requests)
    const stuckCutoff = new Date(Date.now() - STUCK_TIMEOUT_MS).toISOString()
    const { data: stuckItems } = await supabase
      .from('translation_queue')
      .update({ status: 'pending', started_at: null })
      .eq('status', 'processing')
      .lt('started_at', stuckCutoff)
      .select('id')

    if (stuckItems && stuckItems.length > 0) {
      console.log(`[Queue] Recovered ${stuckItems.length} stuck items`)
    }

    // Get pending queue items (ordered by priority and age)
    const { data: queueItems, error: fetchError } = await supabase
      .from('translation_queue')
      .select('*')
      .eq('status', 'pending')
      .lt('attempts', MAX_ATTEMPTS)
      .order('priority', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(BATCH_SIZE)

    if (fetchError) {
      console.error('[Queue] Fetch error:', fetchError)
      return NextResponse.json({ error: 'Failed to fetch queue items' }, { status: 500 })
    }

    if (!queueItems || queueItems.length === 0) {
      // Check if there are items stuck in 'processing' (might be recovered soon)
      const { count: processingCount } = await supabase
        .from('translation_queue')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'processing')

      return NextResponse.json({
        message: 'No pending items in queue',
        processed: 0,
        success: 0,
        failed: 0,
        stillProcessing: processingCount || 0,
      })
    }

    console.log(`[Queue] Processing ${queueItems.length} items`)

    const results = {
      processed: 0,
      success: 0,
      failed: 0,
      skipped: 0,
      details: [] as Array<{ id: string; status: string; error?: string }>,
    }

    for (const item of queueItems as TranslationQueueItem[]) {
      results.processed++

      // Mark as processing
      await supabase
        .from('translation_queue')
        .update({
          status: 'processing',
          started_at: new Date().toISOString(),
          attempts: item.attempts + 1,
        })
        .eq('id', item.id)

      try {
        const result = await processQueueItem(supabase, item)

        if (result.skipped) {
          results.skipped++
          results.details.push({ id: item.id, status: 'skipped' })
        } else if (result.success) {
          results.success++
          results.details.push({ id: item.id, status: 'success' })
        } else {
          results.failed++
          results.details.push({ id: item.id, status: 'failed', error: result.error })
        }
      } catch (error) {
        results.failed++
        const errorMsg = error instanceof Error ? error.message : String(error)
        results.details.push({ id: item.id, status: 'failed', error: errorMsg })

        // Update queue item with error
        await supabase
          .from('translation_queue')
          .update({
            status: item.attempts + 1 >= MAX_ATTEMPTS ? 'failed' : 'pending',
            last_error: errorMsg,
          })
          .eq('id', item.id)
      }
    }

    return NextResponse.json({
      message: `Processed ${results.processed} items`,
      ...results,
    })
  } catch (error) {
    console.error('[Queue] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

interface ProcessResult {
  success: boolean
  skipped?: boolean
  error?: string
}

async function processQueueItem(
  supabase: ReturnType<typeof createAdminClient>,
  item: TranslationQueueItem
): Promise<ProcessResult> {
  // Get the target language's configured model
  const { data: language } = await supabase
    .from('languages')
    .select('llm_model')
    .eq('code', item.target_language)
    .single()

  const model = (language?.llm_model as TranslationModel) || 'gemini-2.5-flash'

  if (item.content_type === 'generated_post' && item.content_id) {
    return await processGeneratedPost(supabase, item, model)
  } else if (item.content_type === 'static_page' && item.content_id) {
    return await processStaticPage(supabase, item, model)
  } else if (item.content_type === 'ui' && item.ui_key) {
    // UI translations are handled separately
    return { success: false, error: 'UI translations not implemented in queue processor' }
  }

  return { success: false, error: 'Invalid queue item: missing content_id or ui_key' }
}

async function processGeneratedPost(
  supabase: ReturnType<typeof createAdminClient>,
  item: TranslationQueueItem,
  model: TranslationModel
): Promise<ProcessResult> {
  // Check if translation already exists and is manually edited
  const { data: existingTranslation } = await supabase
    .from('content_translations')
    .select('id, is_manually_edited')
    .eq('generated_post_id', item.content_id)
    .eq('language_code', item.target_language)
    .single()

  if (existingTranslation?.is_manually_edited) {
    // Skip manually edited translations
    await supabase
      .from('translation_queue')
      .update({ status: 'cancelled', completed_at: new Date().toISOString() })
      .eq('id', item.id)

    return { success: true, skipped: true }
  }

  // Get source post
  const { data: post, error: postError } = await supabase
    .from('generated_posts')
    .select('id, title, excerpt, content, updated_at')
    .eq('id', item.content_id)
    .single()

  if (postError || !post) {
    await updateQueueFailed(supabase, item.id, 'Source post not found')
    return { success: false, error: 'Source post not found' }
  }

  // Translate content
  console.log(`[Queue] Translating post "${post.title}" to ${item.target_language} using ${model}`)

  const sourceContent = parseTipTapContent(post.content)
  const translationResult = await translateContent(
    {
      title: post.title,
      excerpt: post.excerpt,
      content: sourceContent,
    },
    item.target_language as LanguageCode,
    model
  )

  if (!translationResult.success) {
    await updateQueueFailed(supabase, item.id, translationResult.error || 'Translation failed')
    return { success: false, error: translationResult.error }
  }

  // Glossar-Marks NICHT aus der Quelle übertragen, sondern mit der
  // Zielsprach-Begriffsliste neu injizieren (lib/glossary/translate.ts).
  // Wirft bewusst ungefangen — der Aufrufer (POST-Handler-Schleife) fängt
  // Fehler pro Item und setzt status='pending'/'failed' nach MAX_ATTEMPTS,
  // statt eine Übersetzung ohne Links zu speichern.
  const content = await reinjectGlossaryMarksForTranslation(
    sourceContent, translationResult.content, item.target_language as LanguageCode,
  )

  // Save or update translation
  const translationData = {
    generated_post_id: item.content_id,
    language_code: item.target_language,
    // Titel und Teaser laufen an keinem Renderpfad vorbei, der die
    // Typografie setzt (die arbeiten auf TipTap-JSON) — deshalb hier, beim
    // Speichern. Im Franzoesischen zog die Uebersetzung sonst das doppelte
    // Leerzeichen im Guillemet bis in die Newsletter-Betreffzeile
    // (PROD-BEFUND 2026-09-20).
    title: translationResult.title ? typographicQuotes(translationResult.title, item.target_language) : translationResult.title,
    slug: translationResult.slug,
    excerpt: translationResult.excerpt ? typographicQuotes(translationResult.excerpt, item.target_language) : translationResult.excerpt,
    content,
    translation_status: 'completed',
    source_updated_at: post.updated_at,
    translated_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  if (existingTranslation) {
    // Update existing
    await supabase
      .from('content_translations')
      .update(translationData)
      .eq('id', existingTranslation.id)
  } else {
    // Insert new
    await supabase
      .from('content_translations')
      .insert(translationData)
  }

  // Mark queue item as completed
  await supabase
    .from('translation_queue')
    .update({ status: 'completed', completed_at: new Date().toISOString() })
    .eq('id', item.id)

  return { success: true }
}

async function processStaticPage(
  supabase: ReturnType<typeof createAdminClient>,
  item: TranslationQueueItem,
  model: TranslationModel
): Promise<ProcessResult> {
  // Check if translation already exists and is manually edited
  const { data: existingTranslation } = await supabase
    .from('content_translations')
    .select('id, is_manually_edited')
    .eq('static_page_id', item.content_id)
    .eq('language_code', item.target_language)
    .single()

  if (existingTranslation?.is_manually_edited) {
    await supabase
      .from('translation_queue')
      .update({ status: 'cancelled', completed_at: new Date().toISOString() })
      .eq('id', item.id)

    return { success: true, skipped: true }
  }

  // Get source page
  const { data: page, error: pageError } = await supabase
    .from('static_pages')
    .select('id, title, content, updated_at')
    .eq('id', item.content_id)
    .single()

  if (pageError || !page) {
    await updateQueueFailed(supabase, item.id, 'Source page not found')
    return { success: false, error: 'Source page not found' }
  }

  // Translate content
  console.log(`[Queue] Translating page "${page.title}" to ${item.target_language} using ${model}`)

  const translationResult = await translateContent(
    {
      title: page.title,
      content: parseTipTapContent(page.content),
    },
    item.target_language as LanguageCode,
    model
  )

  if (!translationResult.success) {
    await updateQueueFailed(supabase, item.id, translationResult.error || 'Translation failed')
    return { success: false, error: translationResult.error }
  }

  // Save or update translation
  const translationData = {
    static_page_id: item.content_id,
    language_code: item.target_language,
    title: translationResult.title ? typographicQuotes(translationResult.title, item.target_language) : translationResult.title,
    slug: translationResult.slug,
    content: translationResult.content,
    translation_status: 'completed',
    source_updated_at: page.updated_at,
    translated_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  if (existingTranslation) {
    await supabase
      .from('content_translations')
      .update(translationData)
      .eq('id', existingTranslation.id)
  } else {
    await supabase
      .from('content_translations')
      .insert(translationData)
  }

  // Mark queue item as completed
  await supabase
    .from('translation_queue')
    .update({ status: 'completed', completed_at: new Date().toISOString() })
    .eq('id', item.id)

  return { success: true }
}

async function updateQueueFailed(
  supabase: ReturnType<typeof createAdminClient>,
  itemId: string,
  error: string
) {
  await supabase
    .from('translation_queue')
    .update({ status: 'failed', last_error: error })
    .eq('id', itemId)
}

/**
 * GET /api/admin/translations/process-queue
 * Returns queue statistics
 */
export async function GET(request: NextRequest) {
  const session = await getSession()
  const authHeader = request.headers.get('authorization')
  const cronSecretValid = verifyBearerToken(authHeader, process.env.CRON_SECRET)
  if (!session && !cronSecretValid) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const supabase = createAdminClient()

    const { data: stats } = await supabase
      .from('translation_queue')
      .select('status')

    const counts = {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
    }

    stats?.forEach(item => {
      const status = item.status as keyof typeof counts
      if (status in counts) {
        counts[status]++
      }
    })

    return NextResponse.json({ stats: counts, total: stats?.length || 0 })
  } catch (error) {
    console.error('[process-queue GET] Error:', error)
    return NextResponse.json(
      { error: 'Failed to load translation queue stats' },
      { status: 500 }
    )
  }
}
