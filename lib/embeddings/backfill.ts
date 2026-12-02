/**
 * Embedding Backfill - Generate missing embeddings for daily_repo items
 */

import { createAdminClient } from '@/lib/supabase/admin'
import { generateEmbedding, prepareTextForEmbedding } from './generator'

export interface BackfillResult {
  processed: number
  errors: number
  remaining: number
}

export interface BackfillProgress {
  current: number
  total: number
  title?: string
}

/**
 * Generate embeddings for daily_repo items that don't have them
 *
 * @param batchSize - Number of items to process per batch
 * @param maxBatches - Maximum number of batches to process (0 = unlimited)
 * @param onProgress - Optional callback for progress updates
 */
const HARD_MAX_BATCHES = 50

export async function backfillMissingEmbeddings(
  batchSize: number = 50,
  maxBatches: number = 0,
  onProgress?: (progress: BackfillProgress) => void
): Promise<BackfillResult> {
  const supabase = createAdminClient()

  let totalProcessed = 0
  let totalErrors = 0
  let batchCount = 0
  const effectiveMaxBatches = maxBatches > 0 ? Math.min(maxBatches, HARD_MAX_BATCHES) : HARD_MAX_BATCHES
  const seenIds = new Set<string>()

  // Count total missing embeddings first
  const { count: initialMissing } = await supabase
    .from('daily_repo')
    .select('id', { count: 'exact', head: true })
    .is('embedding', null)

  const totalToProcess = initialMissing || 0

  if (totalToProcess === 0) {
    return { processed: 0, errors: 0, remaining: 0 }
  }

  console.log(`[Embedding Backfill] Starting: ${totalToProcess} items missing embeddings (maxBatches=${effectiveMaxBatches})`)

  let offset = 0
  while (batchCount < effectiveMaxBatches) {
    // Fetch items without embeddings using range pagination so short/failed records
    // that remain null never trap the loop (#18).
    const { data: items, error: fetchError } = await supabase
      .from('daily_repo')
      .select('id, title, content')
      .is('embedding', null)
      .order('collected_at', { ascending: false })
      .range(offset, offset + batchSize - 1)

    if (fetchError) {
      console.error('[Embedding Backfill] Fetch error:', fetchError)
      break
    }

    if (!items || items.length === 0) {
      console.log('[Embedding Backfill] No more items to process')
      break
    }

    const unseenItems = items.filter((it) => !seenIds.has(it.id))
    if (unseenItems.length === 0) {
      console.log('[Embedding Backfill] All fetched items already visited, stopping')
      break
    }

    console.log(`[Embedding Backfill] Processing batch ${batchCount + 1} (${unseenItems.length} unseen of ${items.length} items)`)

    let skippedOrErroredThisBatch = 0
    for (const item of unseenItems) {
      seenIds.add(item.id)
      try {
        const text = prepareTextForEmbedding(item.title || '', item.content || '')

        if (text.length < 10) {
          console.log(`[Embedding Backfill] Skipping item ${item.id} - text too short`)
          skippedOrErroredThisBatch++
          continue
        }

        const embedding = await generateEmbedding(text)
        const embeddingString = `[${embedding.join(',')}]`

        const { error: updateError } = await supabase
          .from('daily_repo')
          .update({ embedding: embeddingString })
          .eq('id', item.id)

        if (updateError) {
          throw updateError
        }

        totalProcessed++

        // Report progress
        if (onProgress) {
          onProgress({
            current: totalProcessed,
            total: totalToProcess,
            title: item.title?.slice(0, 50)
          })
        }

        // Small delay to avoid rate limits
        await new Promise(resolve => setTimeout(resolve, 50))
      } catch (error) {
        console.error(`[Embedding Backfill] Error for item ${item.id}:`, error)
        totalErrors++
        skippedOrErroredThisBatch++
      }
    }

    // Advance offset past items that still have embedding=null (skipped/errored).
    // Items that succeeded dropped out of `.is('embedding', null)`.
    offset += skippedOrErroredThisBatch
    batchCount++

    if (items.length < batchSize) {
      break
    }
  }

  // Count remaining
  const { count: remaining } = await supabase
    .from('daily_repo')
    .select('id', { count: 'exact', head: true })
    .is('embedding', null)

  console.log(`[Embedding Backfill] Complete: ${totalProcessed} processed, ${totalErrors} errors, ${remaining || 0} remaining`)

  return {
    processed: totalProcessed,
    errors: totalErrors,
    remaining: remaining || 0
  }
}
