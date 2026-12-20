import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseTiptapContent } from '@/lib/utils/tiptap-to-markdown'
import { generateLeitartikelFromTiptap } from '@/lib/leitartikel/pipeline'

export const runtime = 'nodejs'
export const maxDuration = 300

const LEITARTIKEL_IDS_SETTING_KEY = 'leitartikel_post_ids'

async function readLeitartikelPostIds(
  supabase: ReturnType<typeof createAdminClient>,
): Promise<string[]> {
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', LEITARTIKEL_IDS_SETTING_KEY)
    .maybeSingle()

  const raw = data?.value
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
}

/**
 * GET /api/admin/leitartikel
 * Liefert alle Post-IDs, die über die Leitartikel-Pipeline erzeugt wurden.
 */
export async function GET() {
  const session = await getSession()
  if (!session?.isAdmin) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const supabase = createAdminClient()
  const postIds = await readLeitartikelPostIds(supabase)
  return NextResponse.json({ postIds })
}

/**
 * POST /api/admin/leitartikel
 *
 * Body: { postId: string, source?: 'ai' | 'manual', model?: string }
 *
 * Erzeugt aus einem bestehenden Blogpost einen NEUEN Entwurf (status='draft')
 * im Stil 01 (durcherzählter Tages-Essay). Der Originalpost bleibt unangetastet;
 * Cover-Bilder und alle Artikel-Thumbnails werden auf den neuen Entwurf kopiert.
 */
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session?.isAdmin) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = await request.json().catch(() => ({}))
  const { postId, source = 'ai', model } = body as {
    postId?: string
    source?: 'ai' | 'manual'
    model?: string
  }

  if (!postId || typeof postId !== 'string') {
    return NextResponse.json({ error: 'postId erforderlich' }, { status: 400 })
  }

  const supabase = createAdminClient()

  let orig: {
    id: string
    title: string
    slug: string
    excerpt: string | null
    category: string | null
    content: unknown
    digest_id?: string | null
    cover_image_id?: string | null
    pending_queue_item_ids?: unknown
    pending_glossary_terms?: unknown
  } | null = null

  if (source === 'manual') {
    const { data, error } = await supabase
      .from('posts')
      .select('id, title, slug, excerpt, category, content')
      .eq('id', postId)
      .single()
    if (error || !data) {
      return NextResponse.json({ error: 'Originalpost nicht gefunden' }, { status: 404 })
    }
    orig = data
  } else {
    const { data, error } = await supabase
      .from('generated_posts')
      .select('id, title, slug, excerpt, category, content, digest_id, cover_image_id, pending_queue_item_ids, pending_glossary_terms')
      .eq('id', postId)
      .single()
    if (error || !data) {
      return NextResponse.json({ error: 'Originalpost nicht gefunden' }, { status: 404 })
    }
    orig = data
  }

  const doc = parseTiptapContent(orig.content)
  if (!doc) {
    return NextResponse.json({ error: 'TipTap-Content des Originalposts ist nicht parsebar' }, { status: 400 })
  }

  try {
    const result = await generateLeitartikelFromTiptap(doc, {
      model: model || undefined,
      title: orig.title,
    })

    // Eindeutigen Slug für den neuen Entwurf bestimmen
    const baseSlug = `${orig.slug.replace(/-leitartikel(-\d+)?$/, '')}-leitartikel`.slice(0, 75)
    let uniqueSlug = baseSlug
    for (let suffix = 2; suffix <= 20; suffix++) {
      const { data: existing } = await supabase
        .from('generated_posts')
        .select('id')
        .eq('slug', uniqueSlug)
        .maybeSingle()
      if (!existing) break
      uniqueSlug = `${baseSlug}-${suffix}`
    }

    const newTitle = orig.title.endsWith('(Leitartikel)')
      ? orig.title
      : `${orig.title} (Leitartikel)`

    const { data: newPost, error: insertError } = await supabase
      .from('generated_posts')
      .insert({
        title: newTitle,
        slug: uniqueSlug,
        excerpt: orig.excerpt || null,
        category: orig.category || 'AI & Tech',
        content: result.content,
        word_count: result.wordCount,
        status: 'draft',
        ai_model: result.model,
        digest_id: orig.digest_id ?? null,
        pending_queue_item_ids: orig.pending_queue_item_ids ?? null,
        pending_glossary_terms: orig.pending_glossary_terms ?? null,
      })
      .select('id, title, slug')
      .single()

    if (insertError || !newPost) {
      console.error('[Leitartikel] Insert failed:', insertError)
      return NextResponse.json(
        { error: insertError?.message || 'Entwurf konnte nicht gespeichert werden' },
        { status: 500 },
      )
    }

    // Erzeugte Leitartikel-ID dauerhaft merken (überlebt Umbenennen von Titel/Slug)
    try {
      const existingIds = await readLeitartikelPostIds(supabase)
      if (!existingIds.includes(newPost.id)) {
        const { error: settingsErr } = await supabase
          .from('settings')
          .upsert(
            { key: LEITARTIKEL_IDS_SETTING_KEY, value: [...existingIds, newPost.id] },
            { onConflict: 'key' },
          )
        if (settingsErr) {
          console.warn('[Leitartikel] Speichern der Leitartikel-ID fehlgeschlagen:', settingsErr.message)
        }
      }
    } catch (settingsErr) {
      console.warn('[Leitartikel] Speichern der Leitartikel-ID fehlgeschlagen:', settingsErr)
    }

    // Cover- und Artikel-Thumbnails vom Originalpost kopieren (nur completed)
    let copiedImages = 0
    if (source !== 'manual') {
      const { data: origImages, error: imgReadErr } = await supabase
        .from('post_images')
        .select('*')
        .eq('post_id', orig.id)
        .eq('generation_status', 'completed')

      if (!imgReadErr && Array.isArray(origImages) && origImages.length > 0) {
        let newCoverId: string | null = null
        for (const img of origImages) {
          const clone = { ...(img as Record<string, unknown>) }
          const oldId = clone.id as string | undefined
          delete clone.id
          delete clone.created_at
          delete clone.updated_at
          clone.post_id = newPost.id

          const { data: insertedImg, error: imgInsertErr } = await supabase
            .from('post_images')
            .insert(clone)
            .select('id')
            .single()

          if (!imgInsertErr && insertedImg?.id) {
            copiedImages++
            if (oldId && oldId === orig.cover_image_id) {
              newCoverId = insertedImg.id
            } else if (!newCoverId && (clone.is_cover === true || clone.image_type === 'cover')) {
              newCoverId = insertedImg.id
            }
          } else if (imgInsertErr) {
            console.warn('[Leitartikel] Bild-Kopie fehlgeschlagen:', imgInsertErr.message)
          }
        }

        if (newCoverId) {
          await supabase
            .from('generated_posts')
            .update({ cover_image_id: newCoverId })
            .eq('id', newPost.id)
        }
      }
    }

    return NextResponse.json({
      ok: true,
      id: newPost.id,
      title: newPost.title,
      slug: newPost.slug,
      model: result.model,
      wordCount: result.wordCount,
      originalWordCount: result.originalWordCount,
      attempts: result.attempts,
      copiedImages,
      validation: result.validation,
    })
  } catch (err) {
    console.error('[Leitartikel] Fehler:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Leitartikel-Generierung fehlgeschlagen' },
      { status: 500 },
    )
  }
}
