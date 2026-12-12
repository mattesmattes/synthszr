import { verifyBearerToken } from '@/lib/security/cron-auth'
import { NextRequest, NextResponse } from 'next/server'
import { put } from '@vercel/blob'
import sharp from 'sharp'
import { createAdminClient } from '@/lib/supabase/admin'
import { generateSatiricalImage, applyDithering, whiteToTransparent, isNonRetryableImageError } from '@/lib/gemini/image-generator'
import { getSession, isAdminRequest } from '@/lib/auth/session'

export const maxDuration = 300 // Allow up to 5 minutes for batch thumbnail generation

// Vote-based background colors (sRGB approximation of P3 maximum saturation)
const VOTE_COLORS = {
  NONE: '#00FFFF',   // Neon Cyan - no vote (default)
  BUY: '#00FF00',    // Neon Green (pure green, closest to P3 0,1,0)
  HOLD: '#FFFF00',   // Neon Yellow (pure yellow, closest to P3 1,1,0)
  SELL: '#FF4D00',   // Neon Orange (boosted, closest to P3 1,0.3,0)
} as const

type VoteType = keyof typeof VOTE_COLORS

// Thumbnail size - 604px for Retina displays (302px @ 2x)
// Higher resolution = sharper dithering pattern
const THUMBNAIL_SIZE = 604

interface ArticleThumbnailRequest {
  postId: string
  articles: Array<{
    index: number
    text: string
    vote?: 'BUY' | 'HOLD' | 'SELL' | null
    queueItemId?: string  // Stable link to news_queue item (survives article deletion)
  }>
}

/**
 * Crop image to square and resize to thumbnail size
 * Returns base64 for further processing (dithering, transparency)
 */
async function cropAndResizeToSquare(imageBase64: string): Promise<string> {
  const imageBuffer = Buffer.from(imageBase64, 'base64')

  // Get image metadata
  const metadata = await sharp(imageBuffer).metadata()
  const { width, height } = metadata

  if (!width || !height) {
    throw new Error('Invalid image dimensions')
  }

  // Calculate center crop for square
  const cropSize = Math.min(width, height)
  const left = Math.floor((width - cropSize) / 2)
  const top = Math.floor((height - cropSize) / 2)

  // Crop to square, resize, normalize, then apply tone curve
  // out = 1.13*in - 8. Slope 1.13 preserves (slightly improves) shadow
  // tonal separation; the small negative offset lifts highlights toward
  // 255 instead of crushing shadows. Brighter overall while keeping
  // dark-area detail for the Floyd-Steinberg pass.
  const resizedBuffer = await sharp(imageBuffer)
    .extract({ left, top, width: cropSize, height: cropSize })
    .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .normalise()
    .linear(1.13, -8)
    .png()
    .toBuffer()

  return resizedBuffer.toString('base64')
}

/**
 * POST /api/generate-article-thumbnails
 * Generate circular thumbnails for articles in a post
 */
export async function POST(request: NextRequest) {
  // Require admin authentication
  const session = await getSession()
  const authHeader = request.headers.get('authorization')
  const cronSecretValid = verifyBearerToken(authHeader, process.env.CRON_SECRET)

  if (!session && !cronSecretValid) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body: ArticleThumbnailRequest = await request.json()
    const { postId, articles } = body

    if (!postId || !articles || articles.length === 0) {
      return NextResponse.json(
        { error: 'postId and articles are required' },
        { status: 400 }
      )
    }

    const supabase = createAdminClient()
    const results: Array<{
      index: number
      success: boolean
      error?: string
      nonRetryable?: boolean
      imageId?: string
      imageUrl?: string
      model?: string
    }> = []

    const STALE_GENERATING_MS = 3 * 60 * 1000

    // Process articles sequentially within a single batch request
    for (let i = 0; i < articles.length; i++) {
      const article = articles[i]
      try {
        // Check if thumbnail already exists for this article
        // Priority: Check by queue_item_id (stable), fallback to article_index (legacy)
        let existingThumbnailQuery = supabase
          .from('post_images')
          .select('id, generation_status, created_at')
          .eq('post_id', postId)
          .eq('image_type', 'article_thumbnail')

        if (article.queueItemId) {
          existingThumbnailQuery = existingThumbnailQuery.eq('article_queue_item_id', article.queueItemId)
        } else {
          existingThumbnailQuery = existingThumbnailQuery.eq('article_index', article.index)
        }

        const { data: existingThumbnail } = await existingThumbnailQuery.single()

        if (existingThumbnail) {
          const createdAtMs = existingThumbnail.created_at
            ? new Date(existingThumbnail.created_at).getTime()
            : 0
          const isStaleGenerating =
            existingThumbnail.generation_status === 'generating' &&
            createdAtMs > 0 &&
            Date.now() - createdAtMs > STALE_GENERATING_MS

          if (
            existingThumbnail.generation_status === 'completed' ||
            (existingThumbnail.generation_status === 'generating' && !isStaleGenerating)
          ) {
            console.log(`[Thumbnail] Skipping article ${article.index} - already exists with status: ${existingThumbnail.generation_status}`)
            results.push({
              index: article.index,
              success: true,
              imageId: existingThumbnail.id,
              error: `Skipped - already ${existingThumbnail.generation_status}`
            })
            continue
          }
          // For pending, failed, or stale generating thumbnails, delete and regenerate
          console.log(`[Thumbnail] Regenerating ${isStaleGenerating ? 'stale generating' : existingThumbnail.generation_status} thumbnail for article ${article.index}`)
          await supabase.from('post_images').delete().eq('id', existingThumbnail.id)
        }

        console.log(`[Thumbnail] Generating thumbnail ${article.index + 1}/${articles.length} for post ${postId}`)

        // Determine vote color
        const voteType: VoteType = article.vote || 'NONE'
        const voteColor = VOTE_COLORS[voteType]

        // Create pending image record
        const { data: imageRecord, error: insertError } = await supabase
          .from('post_images')
          .insert({
            post_id: postId,
            image_url: '',
            source_text: article.text.slice(0, 2000),
            generation_status: 'generating',
            article_index: article.index,
            article_queue_item_id: article.queueItemId || null,  // Stable link to queue item
            vote_color: voteColor,
            image_type: 'article_thumbnail',
          })
          .select()
          .single()

        if (insertError || !imageRecord) {
          console.error('Failed to create thumbnail record:', insertError)
          results.push({ index: article.index, success: false, error: 'Failed to create record' })
          continue
        }

        // Generate the image (use shorter text for thumbnails)
        const thumbnailText = article.text.slice(0, 500)
        // Step 1: Generate raw image (no dithering yet). fast=true switches
        // OpenAI gpt-image-2 to quality:'low' and Nano Banana 3 to minimal thinking.
        const result = await generateSatiricalImage(thumbnailText, { fast: true })

        if (!result.success || !result.imageBase64) {
          const errorMessage = result.error || 'Image generation failed'
          const nonRetryable = isNonRetryableImageError(errorMessage)
          await supabase
            .from('post_images')
            .update({
              generation_status: 'failed',
              error_message: errorMessage,
            })
            .eq('id', imageRecord.id)

          results.push({
            index: article.index,
            success: false,
            error: errorMessage,
            nonRetryable,
            imageId: imageRecord.id,
          })
          continue
        }

        // Step 2: Crop to square and resize to thumbnail size FIRST
        const squareBase64 = await cropAndResizeToSquare(result.imageBase64)

        // Step 3: Apply dithering (contrast already boosted via normalise)
        const dithered = await applyDithering(squareBase64, 1.0, 1)

        // Step 4: Convert white to transparent (web-compatible transparent PNG)
        const processed = await whiteToTransparent(dithered.base64)

        // Convert to buffer for upload
        const squareThumbnail = Buffer.from(processed.base64, 'base64')

        // Upload to Vercel Blob
        const fileName = `post-images/${postId}/thumbnail-${article.index}-${imageRecord.id}.png`

        try {
          const blob = await put(fileName, squareThumbnail, {
            access: 'public',
            contentType: 'image/png',
          })

          let savedImageId = imageRecord.id
          const { data: updatedRows, error: updateError } = await supabase
            .from('post_images')
            .update({
              image_url: blob.url,
              generation_status: 'completed',
              error_message: null,
            })
            .eq('id', imageRecord.id)
            .select('id')

          if (updateError || !updatedRows || updatedRows.length === 0) {
            console.warn(`[Thumbnail] Update affected 0 rows for ${imageRecord.id} (deleted mid-flight?), inserting fallback row`)
            const { data: fallbackRow, error: fallbackError } = await supabase
              .from('post_images')
              .insert({
                post_id: postId,
                image_url: blob.url,
                source_text: article.text.slice(0, 2000),
                generation_status: 'completed',
                article_index: article.index,
                article_queue_item_id: article.queueItemId || null,
                vote_color: voteColor,
                image_type: 'article_thumbnail',
              })
              .select('id')
              .single()

            if (fallbackError || !fallbackRow) {
              throw new Error(fallbackError?.message || 'Failed to persist completed thumbnail')
            }
            savedImageId = fallbackRow.id
          }

          results.push({
            index: article.index,
            success: true,
            imageId: savedImageId,
            imageUrl: blob.url,
            model: result.model,
          })

          console.log(`[Thumbnail] Generated thumbnail ${article.index + 1}/${articles.length} successfully`)
        } catch (uploadError) {
          console.error('Failed to upload/persist thumbnail:', uploadError)
          await supabase
            .from('post_images')
            .update({
              generation_status: 'failed',
              error_message: 'Failed to upload or save thumbnail',
            })
            .eq('id', imageRecord.id)

          results.push({ index: article.index, success: false, error: 'Upload failed', imageId: imageRecord.id })
        }
      } catch (itemError) {
        console.error('Thumbnail generation error:', itemError)
        results.push({
          index: article.index,
          success: false,
          error: itemError instanceof Error ? itemError.message : 'Unknown error',
        })
      }

      // Brief delay only between multiple items in a batch, never after the final item
      if (i < articles.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
    }

    return NextResponse.json({
      success: results.some(r => r.success),
      generated: results.filter(r => r.success).length,
      failed: results.filter(r => !r.success).length,
      results,
    })
  } catch (error) {
    console.error('Article thumbnails error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

/**
 * GET /api/generate-article-thumbnails
 * Get article thumbnails for a post (public endpoint - read only)
 */
export async function GET(request: NextRequest) {
  // Public endpoint - no auth required for reading thumbnails
  const { searchParams } = new URL(request.url)
  const postId = searchParams.get('postId')

  if (!postId) {
    return NextResponse.json({ error: 'postId is required' }, { status: 400 })
  }

  const supabase = createAdminClient()
  const isAdmin = await isAdminRequest(request)

  if (!isAdmin) {
    const { data: publishedPost } = await supabase
      .from('generated_posts')
      .select('id')
      .eq('id', postId)
      .eq('status', 'published')
      .maybeSingle()

    if (!publishedPost) {
      return NextResponse.json(
        { thumbnails: [] },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      )
    }
  }

  // Nur die vom Client (tiptap-renderer/news-headings) tatsächlich genutzten
  // Spalten laden statt der kompletten Zeile (spart Egress bei jedem Pageview).
  const selectCols = isAdmin
    ? 'id, article_index, article_queue_item_id, image_url, generation_status, error_message'
    : 'id, article_index, article_queue_item_id, image_url, generation_status'
  let query = supabase
    .from('post_images')
    .select(selectCols)
    .eq('post_id', postId)
    .eq('image_type', 'article_thumbnail')

  if (!isAdmin) {
    query = query.eq('generation_status', 'completed')
  }

  const { data: thumbnails, error } = await query.order('article_index', { ascending: true })

  if (error) {
    console.error('[generate-article-thumbnails] GET error:', error.message)
    return NextResponse.json({ error: 'Thumbnails konnten nicht geladen werden' }, { status: 500 })
  }

  // Thumbnails ändern sich pro Post nur selten (Regenerierung ist die
  // Ausnahme) → kurzes Edge-Caching mit SWR reduziert DB-Treffer pro Pageview.
  return NextResponse.json(
    { thumbnails },
    {
      headers: {
        'Cache-Control': isAdmin ? 'private, no-store' : 'public, s-maxage=60, stale-while-revalidate=300',
      },
    }
  )
}

/**
 * DELETE /api/generate-article-thumbnails
 * Delete article thumbnails for a post (admin only)
 * Optional: articleIndex or queueItemId param to delete only a single thumbnail
 */
export async function DELETE(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const postId = searchParams.get('postId')
  const articleIndex = searchParams.get('articleIndex')
  const queueItemId = searchParams.get('queueItemId')

  if (!postId) {
    return NextResponse.json({ error: 'postId is required' }, { status: 400 })
  }

  const supabase = createAdminClient()

  // Build query - optionally filter by queueItemId (stable) or article_index (legacy)
  let query = supabase
    .from('post_images')
    .delete()
    .eq('post_id', postId)
    .eq('image_type', 'article_thumbnail')

  if (queueItemId) {
    // Prefer queue item ID (stable identifier)
    query = query.eq('article_queue_item_id', queueItemId)
  } else if (articleIndex !== null) {
    // Fallback to article index (legacy)
    query = query.eq('article_index', parseInt(articleIndex, 10))
  }

  const { error, count } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true, deleted: count })
}
