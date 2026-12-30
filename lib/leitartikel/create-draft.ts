import { createAdminClient } from '@/lib/supabase/admin'
import { parseTiptapContent } from '@/lib/utils/tiptap-to-markdown'
import {
  generateLeitartikelFromTiptap,
  type LeitartikelVariant,
} from '@/lib/leitartikel/pipeline'

const VARIANT_CONFIG: Record<
  LeitartikelVariant,
  {
    settingKey: string
    slugSuffix: string
    titleSuffix: string
    logTag: string
    errorLabel: string
  }
> = {
  standard: {
    settingKey: 'leitartikel_post_ids',
    slugSuffix: '-leitartikel',
    titleSuffix: '(Leitartikel)',
    logTag: 'Leitartikel',
    errorLabel: 'Leitartikel-Generierung',
  },
  mattes: {
    settingKey: 'leitartikel_mattes_post_ids',
    slugSuffix: '-leitartikel-mattes',
    titleSuffix: '(Leitartikel-Mattes)',
    logTag: 'Leitartikel-Mattes',
    errorLabel: 'Leitartikel-Mattes-Generierung',
  },
}

export async function readVariantPostIds(
  supabase: ReturnType<typeof createAdminClient>,
  variant: LeitartikelVariant,
): Promise<string[]> {
  const { settingKey } = VARIANT_CONFIG[variant]
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', settingKey)
    .maybeSingle()

  const raw = data?.value
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
}

export async function createLeitartikelDraft(params: {
  postId: string
  source?: 'ai' | 'manual'
  model?: string
  variant: LeitartikelVariant
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { postId, source = 'ai', model, variant } = params
  const cfg = VARIANT_CONFIG[variant]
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
      return { status: 404, body: { error: 'Originalpost nicht gefunden' } }
    }
    orig = data
  } else {
    const { data, error } = await supabase
      .from('generated_posts')
      .select('id, title, slug, excerpt, category, content, digest_id, cover_image_id, pending_queue_item_ids, pending_glossary_terms')
      .eq('id', postId)
      .single()
    if (error || !data) {
      return { status: 404, body: { error: 'Originalpost nicht gefunden' } }
    }
    orig = data
  }

  const doc = parseTiptapContent(orig.content)
  if (!doc) {
    return { status: 400, body: { error: 'TipTap-Content des Originalposts ist nicht parsebar' } }
  }

  try {
    const result = await generateLeitartikelFromTiptap(doc, {
      model: model || undefined,
      title: orig.title,
      variant,
    })

    // Eindeutigen Slug bestimmen (vorherige Leitartikel-/Mattes-Suffixe sauber entfernen)
    const strippedSlug = orig.slug.replace(/-leitartikel(?:-mattes)?(-\d+)?$/i, '')
    const maxBaseLen = 75 - cfg.slugSuffix.length
    const baseSlug = `${strippedSlug.slice(0, Math.max(10, maxBaseLen))}${cfg.slugSuffix}`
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

    const strippedTitle = orig.title
      .replace(/\s*\(Leitartikel(?:-Mattes)?\)\s*$/i, '')
      .trim()
    const newTitle = `${strippedTitle || orig.title} ${cfg.titleSuffix}`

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
      console.error(`[${cfg.logTag}] Insert failed:`, insertError)
      return {
        status: 500,
        body: { error: insertError?.message || 'Entwurf konnte nicht gespeichert werden' },
      }
    }

    // Erzeugte Post-ID dauerhaft merken (überlebt Umbenennen von Titel/Slug)
    try {
      const existingIds = await readVariantPostIds(supabase, variant)
      if (!existingIds.includes(newPost.id)) {
        const { error: settingsErr } = await supabase
          .from('settings')
          .upsert(
            { key: cfg.settingKey, value: [...existingIds, newPost.id] },
            { onConflict: 'key' },
          )
        if (settingsErr) {
          console.warn(`[${cfg.logTag}] Speichern der Post-ID fehlgeschlagen:`, settingsErr.message)
        }
      }
    } catch (settingsErr) {
      console.warn(`[${cfg.logTag}] Speichern der Post-ID fehlgeschlagen:`, settingsErr)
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
            console.warn(`[${cfg.logTag}] Bild-Kopie fehlgeschlagen:`, imgInsertErr.message)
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

    return {
      status: 200,
      body: {
        ok: true,
        id: newPost.id,
        title: newPost.title,
        slug: newPost.slug,
        variant,
        model: result.model,
        wordCount: result.wordCount,
        originalWordCount: result.originalWordCount,
        attempts: result.attempts,
        copiedImages,
        validation: result.validation,
      },
    }
  } catch (err) {
    console.error(`[${cfg.logTag}] Fehler:`, err)
    return {
      status: 500,
      body: { error: err instanceof Error ? err.message : `${cfg.errorLabel} fehlgeschlagen` },
    }
  }
}
