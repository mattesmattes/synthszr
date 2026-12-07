import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import { pregenerateStockSynthszr } from '@/lib/stock-synthszr/pregenerate'
import { syncPostCompanyMentions } from '@/lib/companies/sync'
import { queueTranslations } from '@/lib/translations/queue'
import { parseTipTapContent } from '@/lib/utils/safe-json'
import { embedPostContent, upsertPostEmbedding } from '@/lib/search/embeddings'
import { applyGlossaryConfirmation } from '@/lib/glossary/confirm'
import { createOrGetJob } from '@/lib/glossary/jobs/service'
import type { GlossaryCandidate } from '@/lib/glossary/types'
import { revalidatePostPaths } from '@/lib/comments/service'

const DEFAULT_GENERATED_POST_SELECT =
  'id, digest_id, prompt_id, title, slug, excerpt, category, content, word_count, status, ai_model, cover_image_id, pending_queue_item_ids, pending_glossary_terms, created_at, updated_at'

// maxDuration=300 ist raus (Umbau 2026-08-06): das war ausschliesslich fuer
// die synchrone Begriffs-Erzeugung im PATCH-Pfad da (bis zu drei Begriffe a
// 45-90s, also bis zu 270s direkt am 300s-Limit — der Betreiber sah einen
// haengenden Speichern-Knopf, im schlechten Fall einen 504). Diese Erzeugung
// laeuft jetzt im servergetriebenen 'pending'-Job (s. PATCH unten), der PATCH-
// Pfad selbst macht nur noch schnelle DB-Updates. Der Vercel-Plattform-Default
// reicht dafuer.

/**
 * Fehlt die Spalte generated_posts.published_at (Migration
 * 20261006090000_curation_phase0.sql noch nicht angewendet)?
 *
 * BEFUND 2026-10-08 (Abschluss-Review Curation Phase 0, A-1/E-1): PATCH und
 * PUT schreiben published_at im SELBEN Update wie status='published'.
 * PostgREST lehnt eine unbekannte Spalte im Update-Body als Ganzes ab
 * (PGRST204 „Could not find the 'published_at' column … in the schema
 * cache", direkt aus Postgres 42703) — ohne Rückfall scheiterte damit jede
 * Erstveröffentlichung mit 500, sobald der Branch vor der Migration deployt
 * ist (Vercel deployt main automatisch). Darum: genau dieser Fehler →
 * Update einmal OHNE published_at wiederholen. Der Zeitstempel fehlt dann
 * (NULL, wie beim fail-closed Vorzustand-Read), der Publish selbst geht durch.
 */
function isMissingPublishedAtColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return (error.code === 'PGRST204' || error.code === '42703') && /published_at/.test(error.message ?? '')
}

/**
 * Wert für console-Ausgaben entschärfen: CR/LF raus, auf 200 Zeichen gekürzt.
 *
 * CodeQL js/log-injection + js/tainted-format-string, PR #13, 2026-10-09:
 * `id` stammt aus dem Request-Body und stand per Template-Literal im ERSTEN
 * console-Argument — ein \r\n darin fälschte Logzeilen, ein %s/%o steuerte
 * die Formatierung. Deshalb konstanter Format-String, Werte als weitere
 * Argumente durch diese Funktion. Auch PostgREST-Fehlertexte laufen hindurch:
 * Postgres zitiert ungültige Eingaben wörtlich (z. B. bei uuid-Fehlern).
 */
function logSafe(v: unknown): string {
  return String(v).replace(/\n|\r/g, '').slice(0, 200)
}

/**
 * Setzt `alreadyPublished` in der Kandidatenliste eines Artikels auf den
 * AKTUELLEN Stand. Das Freigabe-Panel blendet damit alles aus, was schon im
 * Lexikon steht (Betreiber-Wunsch 2026-08-07).
 *
 * Warum hier und nicht nur in buildCandidateList: die Liste liegt als
 * schemaloses JSON in `pending_glossary_terms` und ist eine MOMENTAUFNAHME vom
 * Zeitpunkt ihrer Erzeugung. Ein Begriff, der seitdem veröffentlicht wurde —
 * durch einen anderen Artikel, den Crawl oder den Cron —, stünde dort weiterhin
 * als offen. Ausserdem tragen alle vor dieser Änderung geschriebenen Listen das
 * Feld gar nicht, und genau die liegen gerade in den offenen Artikeln.
 *
 * Fehler degradieren bewusst zum alten Verhalten (Liste unverändert, Panel
 * zeigt alles): eine nicht gefilterte Liste ist unbequem, eine faelschlich
 * gefilterte verschluckt eine echte Freigabe-Entscheidung.
 */
async function withGlossaryPublishState(
  supabase: ReturnType<typeof createAdminClient>,
  row: unknown,
): Promise<unknown> {
  const candidates = (row as { pending_glossary_terms?: unknown } | null)?.pending_glossary_terms
  if (!Array.isArray(candidates) || candidates.length === 0) return row
  const slugs = (candidates as GlossaryCandidate[]).map((c) => c?.slug).filter(Boolean)
  if (slugs.length === 0) return row

  // Ein `.in()` mit der vollen Slug-Liste ist hier unbedenklich: der groesste
  // bekannte Artikel hatte 109 Begriffe, das sind rund 2.700 Zeichen im
  // Query-String. Die Grenze liegt bei ueber 11.000 (s. TRANSLATION_CHUNK in
  // lib/glossary/terms.ts) — bei Listen dieser Groessenordnung waere zu
  // stueckeln.
  const { data, error } = await supabase
    .from('glossary_terms')
    .select('slug')
    .in('slug', slugs)
    .eq('status', 'published')
  if (error) {
    console.error('[Glossary] Freigabe-Status nicht ladbar:', error.message)
    return row
  }
  const published = new Set((data ?? []).map((r) => (r as { slug: string }).slug))
  return {
    ...(row as Record<string, unknown>),
    pending_glossary_terms: (candidates as GlossaryCandidate[]).map((c) =>
      published.has(c.slug) ? { ...c, alreadyPublished: true } : c,
    ),
  }
}

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')
  const status = searchParams.get('status')
  const select = searchParams.get('select')
  const limit = searchParams.get('limit')

  // Security-Stufe 2 (Welle 1b): gezielte Abfragen für app/admin/page.tsx —
  // Einzel-Post per id, bzw. Liste mit custom select (optional nach status
  // gefiltert). Getriggert über die Query-Params, damit das bestehende
  // Verhalten ohne Params (voller Join, s.u. — für generated-articles/page.tsx)
  // unverändert bleibt.
  // Security-Stufe 2 (Welle 1d): optionaler ?limit-Param für
  // app/admin/newsletter-send/page.tsx (bisher .limit(20) im Browser-Query).
  if (id || select || status) {
    try {
      const supabase = createAdminClient()

      if (id) {
        const { data, error } = await supabase
          .from('generated_posts')
          .select(select || DEFAULT_GENERATED_POST_SELECT)
          .eq('id', id)
          .single()
        if (error) return NextResponse.json({ error: error.message }, { status: 500 })
        return NextResponse.json(await withGlossaryPublishState(supabase, data))
      }

      let query = supabase
        .from('generated_posts')
        .select(select || DEFAULT_GENERATED_POST_SELECT)
        .order('created_at', { ascending: false })
      if (status) query = query.eq('status', status)
      if (limit) query = query.limit(parseInt(limit, 10))
      const { data, error } = await query
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json(data)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Unbekannter Fehler' },
        { status: 500 }
      )
    }
  }

  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from('generated_posts')
      .select(`
        ${DEFAULT_GENERATED_POST_SELECT},
        digest:daily_digests(id, digest_date, analysis_content, word_count),
        prompt:ghostwriter_prompts(name)
      `)
      .order('created_at', { ascending: false })

    // Batch-load source items for all unique digest dates instead of N+1 queries
    if (data && data.length > 0) {
      const uniqueDates = [...new Set(
        data
          .map((post) => (post as { digest?: { digest_date?: string } | null }).digest?.digest_date)
          .filter((d): d is string => Boolean(d))
      )]

      if (uniqueDates.length > 0) {
        const { data: allSources } = await supabase
          .from('daily_repo')
          .select('id, title, source_url, source_email, source_type, collected_at, newsletter_date')
          .in('newsletter_date', uniqueDates)
          .order('collected_at', { ascending: true })

        const sourcesByDate = new Map<string, typeof allSources>()
        for (const s of allSources ?? []) {
          const d = (s as { newsletter_date?: string }).newsletter_date
          if (!d) continue
          const arr = sourcesByDate.get(d)
          if (arr) arr.push(s)
          else sourcesByDate.set(d, [s])
        }

        for (const post of data) {
          const digest = (post as { digest?: { id?: string; digest_date?: string; sources?: unknown[] } | null }).digest
          if (digest?.id && digest.digest_date) {
            const sources = sourcesByDate.get(digest.digest_date)
            if (sources) {
              digest.sources = sources
            }
          }
        }
      }
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json(data)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unbekannter Fehler' },
      { status: 500 }
    )
  }
}

// Security-Stufe 2 (Welle 1b): Insert für app/admin/digests/page.tsx
// (savePostAsDraft — legt den Ghostwriter-Entwurf als generated_posts-Zeile an).
// Security-Stufe 2 (Welle 1c): um die zusätzlichen Felder aus
// app/admin/create-article/page.tsx (saveAsDraft) erweitert — alle optional,
// damit der bestehende Aufrufer (nur digest_id/title/content/word_count/status)
// unverändert weiterläuft.
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const {
      digest_id,
      prompt_id,
      title,
      slug,
      excerpt,
      category,
      content,
      word_count,
      status,
      created_at,
      ai_model,
      pending_queue_item_ids,
    } = body
    if (!title || !content) {
      return NextResponse.json({ error: 'title und content erforderlich' }, { status: 400 })
    }

    const insertData: Record<string, unknown> = {
      digest_id,
      title,
      content,
      word_count,
      status: status || 'draft',
    }
    if (prompt_id !== undefined) insertData.prompt_id = prompt_id
    if (slug !== undefined) insertData.slug = slug
    if (excerpt !== undefined) insertData.excerpt = excerpt
    if (category !== undefined) insertData.category = category
    if (created_at !== undefined) insertData.created_at = created_at
    if (ai_model !== undefined) insertData.ai_model = ai_model
    if (pending_queue_item_ids !== undefined) insertData.pending_queue_item_ids = pending_queue_item_ids

    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from('generated_posts')
      .insert(insertData)
      .select()
      .single()

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unbekannter Fehler' },
      { status: 500 }
    )
  }
}

// Security-Stufe 2 (Welle 1c): PATCH für app/admin/generated-articles/edit/[id]/page.tsx.
// Reine State-Updates ohne Nebeneffekte (Embedding-Refresh, Pregenerate,
// Translations-Queue laufen weiterhin nur über die bestehende PUT-Route).
// Übernimmt exakt die Felder, die die Seite bisher direkt per Browser-Client
// geschrieben hat (Titel/Slug/Metadaten-Update und das schlanke
// pending_queue_item_ids-Update beim Entfernen einzelner Queue-Items).
export async function PATCH(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { id } = body
    if (!id) {
      return NextResponse.json({ error: 'id erforderlich' }, { status: 400 })
    }

    const updateData: Record<string, unknown> = {}
    if (body.title !== undefined) updateData.title = body.title
    if (body.slug !== undefined) updateData.slug = body.slug
    if (body.excerpt !== undefined) updateData.excerpt = body.excerpt
    if (body.category !== undefined) updateData.category = body.category
    if (body.content !== undefined) updateData.content = body.content
    if (body.status !== undefined) updateData.status = body.status
    if (body.updated_at !== undefined) updateData.updated_at = body.updated_at
    if (body.pending_queue_item_ids !== undefined) updateData.pending_queue_item_ids = body.pending_queue_item_ids

    const supabase = createAdminClient()

    // published_at (Curation Phase 0, Betreiber-Vorgabe 2026-10-05): der
    // Zeitpunkt des Übergangs auf 'published' ist die Zeitbasis für
    // published_units und das as-of der Baseline-Messung. BEFUND 2026-10-06:
    // diese PATCH-Route (Editor-Speichern) ist der häufigere Publish-Pfad und
    // kannte den Vorzustand bisher nicht — nur PUT hatte wasPublished.
    // Regel: nur beim ERSTEN Übergang setzen. Ein erneutes Speichern eines
    // schon veröffentlichten Artikels lässt published_at unverändert, sonst
    // würde jede Korrektur das as-of nach vorn schieben.
    if (body.status === 'published') {
      const { data: currentPost, error: readError } = await supabase
        .from('generated_posts')
        .select('status')
        .eq('id', id)
        .maybeSingle()
      // Fail-closed (Review-Fund Task 2): bei PostgREST-Fehler ist currentPost
      // null und sähe wie „noch nie veröffentlicht" aus — ein schon
      // veröffentlichter Artikel bekäme einen neuen Zeitstempel, das as-of
      // rutscht still nach vorn. Lieber einmal kein published_at (NULL ist
      // in Task 10/15 sichtbar) als ein falsches. Das Speichern selbst
      // scheitert daran nicht.
      if (readError) {
        console.error('[Curation] published_at für Post %s nicht gesetzt — Vorzustand-Read fehlgeschlagen:', logSafe(id), logSafe(readError.message))
      } else if (currentPost?.status !== 'published') {
        updateData.published_at = new Date().toISOString()
      }
    }

    // Fachbegriff-Lexikon (Task 11): Mark-Injektion und Draft-Freigabe
    // serverseitig, nicht im Client — der Browser hat keinen Service-Role-
    // Zugriff, und dieselbe Injektion muss auch die Übersetzungs- und
    // Backfill-Pfade bedienen, die nie über den Editor laufen.
    if (Array.isArray(body.confirmedGlossarySlugs) && body.confirmedGlossarySlugs.length > 0) {
      const confirmedSlugs = body.confirmedGlossarySlugs as string[]

      // Umbau 2026-08-06: hier wird NICHTS mehr erzeugt. Bestätigte Begriffe,
      // die schon als Draft existieren, werden weiterhin synchron
      // veröffentlicht und im Artikeltext verlinkt (applyGlossaryConfirmation)
      // — das verspricht der Panel-Text wörtlich ("Bestätigte Begriffe werden
      // beim Speichern veröffentlicht und im Artikeltext verlinkt"). Begriffe,
      // die es noch nicht gibt, findet applyGlossaryConfirmation einfach
      // nicht (der .eq('status','draft')-Filter trifft nichts) — ihre
      // Erzeugung übernimmt weiter unten der 'pending'-Job.
      const result = await applyGlossaryConfirmation(
        supabase,
        id,
        confirmedSlugs,
        updateData.content as string | undefined,
      )
      if (result.content !== undefined) updateData.content = result.content

      // Braucht mindestens einer der bestätigten Slugs noch eine Erzeugung?
      // Gleiche Regel wie openCount im Freigabe-Panel
      // (glossary-approval-panel.tsx:74) — ohne diese Prüfung würde JEDES
      // Speichern mit ausschließlich bereits vorhandenen bestätigten
      // Begriffen einen leeren, sich selbst sofort schließenden Job anlegen.
      const { data: postRow } = await supabase
        .from('generated_posts')
        .select('pending_glossary_terms')
        .eq('id', id)
        .maybeSingle()
      const pendingTerms = ((postRow as { pending_glossary_terms?: unknown } | null)
        ?.pending_glossary_terms ?? []) as GlossaryCandidate[]
      const confirmedSet = new Set(confirmedSlugs)
      const needsGeneration = pendingTerms.some(
        (c) => confirmedSet.has(c.slug) && c.needsGeneration,
      )

      if (needsGeneration) {
        // pending_glossary_terms bleibt hier UNANGETASTET — das ist der Kern
        // dieses Umbaus. Sie wird ausschließlich von runPendingUnit geleert,
        // und zwar erst, wenn AUSNAHMSLOS ALLE bestätigten Slugs tatsächlich
        // veröffentlicht wurden (Review-Fund 2026-08-05, pending-run.ts). Ein
        // Leeren hier — unabhängig davon, ob result.publishedSlugs für andere,
        // schon existierende Slugs nicht-leer ist — wäre genau der
        // Datenverlust-Pfad, der gestern geschlossen wurde: ein noch nicht
        // erzeugter Kandidat würde spurlos aus der Liste verschwinden.
        //
        // createOrGetJob ist idempotent (glossary_jobs_one_open_per_kind,
        // geschlüsselt nach (kind, postId)) — ein zweites Speichern liefert
        // den bereits laufenden Job zurück statt zu scheitern.
        try {
          await createOrGetJob(supabase, 'pending', { postId: id, confirmedSlugs })
        } catch (err) {
          // Das Anlegen des Jobs ist eine Zugabe zum Speichern des Artikels —
          // sie darf ihn unter keinen Umständen mitnehmen (gleiches Prinzip
          // wie vorher bei ensureConfirmedTermsExist). Ein erneuter
          // Speicherversuch oder ein Klick im Freigabe-Panel kann es
          // nachholen.
          console.error(`[Glossary] Pending-Job für Post ${id} nicht anlegbar:`, err)
        }
      } else if (result.publishedSlugs.length > 0) {
        // Nichts musste erzeugt werden — derselbe Endzustand wie vor diesem
        // Umbau: die Liste ist abgearbeitet, sie kann geleert werden.
        updateData.pending_glossary_terms = null
      }
    }

    let { error } = await supabase
      .from('generated_posts')
      .update(updateData)
      .eq('id', id)

    // Rückfall ohne published_at, solange die Migration fehlt (isMissingPublishedAtColumn).
    if ('published_at' in updateData && isMissingPublishedAtColumn(error)) {
      console.error('[Curation] published_at-Spalte fehlt (Migration 20261006090000 nicht angewendet) — Post %s ohne published_at gespeichert:', logSafe(id), logSafe(error?.message))
      const { published_at: _omit, ...withoutPublishedAt } = updateData
      ;({ error } = await supabase
        .from('generated_posts')
        .update(withoutPublishedAt)
        .eq('id', id))
    }

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    // Artikelseiten cachen seit 2026-09-19 10 statt 1 Minute (Egress) —
    // Änderungen daher aktiv in alle Locale-Kopien schieben.
    await revalidatePostPaths(supabase, 'generated_posts', id)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unbekannter Fehler' },
      { status: 500 }
    )
  }
}

export async function PUT(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { id, title, slug, excerpt, category, content, status } = body

    if (!id) {
      return NextResponse.json({ error: 'ID erforderlich' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const updateData: Record<string, unknown> = {}
    if (title !== undefined) updateData.title = title
    if (slug !== undefined) updateData.slug = slug
    if (excerpt !== undefined) updateData.excerpt = excerpt
    if (category !== undefined) updateData.category = category
    if (content !== undefined) {
      // Stringify content for TEXT column (not JSONB)
      updateData.content = typeof content === 'string' ? content : JSON.stringify(content)
      // Extract text from TipTap JSON to count words
      const extractText = (node: Record<string, unknown>): string => {
        if (node.text) return node.text as string
        if (node.content && Array.isArray(node.content)) {
          return node.content.map(extractText).join(' ')
        }
        return ''
      }
      const contentObj = parseTipTapContent(content)
      const text = extractText(contentObj)
      updateData.word_count = text.split(/\s+/).filter(Boolean).length
    }
    if (status !== undefined) updateData.status = status

    // Check if we're publishing (need to know previous status)
    let wasPublished = false
    let existingPostContent: unknown = undefined
    if (status === 'published') {
      const { data: currentPost, error: readError } = await supabase
        .from('generated_posts')
        .select('status, content')
        .eq('id', id)
        .single()
      wasPublished = currentPost?.status === 'published'
      existingPostContent = currentPost?.content
      // published_at nur beim ERSTEN Übergang auf 'published' — gleiche Regel
      // wie in PATCH (Curation Phase 0, Betreiber-Vorgabe 2026-10-05). PUT
      // kannte den Vorzustand schon für Pregenerate/Translations; hier
      // hängt sich der Zeitstempel an dieselbe Erkennung. Fail-closed wie in
      // PATCH: bei Read-Fehler kein Zeitstempel. wasPublished selbst bleibt
      // bei Fehler false wie bisher — Pregenerate und Translations sind
      // wiederholbar, ein falscher Zeitstempel nicht.
      if (readError) {
        console.error('[Curation] published_at für Post %s nicht gesetzt — Vorzustand-Read fehlgeschlagen:', logSafe(id), logSafe(readError.message))
      } else if (!wasPublished) {
        updateData.published_at = new Date().toISOString()
      }
    }

    let { data, error } = await supabase
      .from('generated_posts')
      .update(updateData)
      .eq('id', id)
      .select()
      .single()

    // Rückfall ohne published_at, solange die Migration fehlt (isMissingPublishedAtColumn).
    if ('published_at' in updateData && isMissingPublishedAtColumn(error)) {
      console.error('[Curation] published_at-Spalte fehlt (Migration 20261006090000 nicht angewendet) — Post %s ohne published_at gespeichert:', logSafe(id), logSafe(error?.message))
      const { published_at: _omit, ...withoutPublishedAt } = updateData
      ;({ data, error } = await supabase
        .from('generated_posts')
        .update(withoutPublishedAt)
        .eq('id', id)
        .select()
        .single())
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Refresh search embedding whenever content changed on a published
    // post. Async + non-blocking. Errors are logged, never thrown — the
    // post update should succeed even if Gemini is rate-limited.
    if (content && (status === 'published' || data?.status === 'published')) {
      embedPostContent({
        title: data?.title,
        excerpt: data?.excerpt,
        content,
      })
        .then((vec) => upsertPostEmbedding(id, vec))
        .then(() => console.log(`[search] Embedding refreshed for post ${id}`))
        .catch((err) => console.error(`[search] Embedding refresh failed for post ${id}:`, err))
    }

    // Pre-generate Stock-Synthszr when publishing (async, don't block response)
    // This requires content - if not in request, use the content already in DB
    if (status === 'published' && !wasPublished) {
      // Get content for stock-synthszr: from request or from earlier DB read
      const contentForProcessing = content || existingPostContent || data?.content

      if (contentForProcessing) {
        const contentToProcess = typeof contentForProcessing === 'string' ? contentForProcessing : JSON.stringify(contentForProcessing)
        pregenerateStockSynthszr(contentToProcess)
          .then((result) => {
            console.log(`[stock-synthszr] Pre-generation complete: ${result.generated} generated, ${result.skipped} cached, ${result.errors} errors`)
          })
          .catch((err) => {
            console.error('[stock-synthszr] Pre-generation failed:', err)
          })
      }

      // Queue translations for all active languages (async, don't block response)
      // This does NOT require content - it just needs the post ID
      queueTranslations('generated_post', id, 10)
        .then((result) => {
          if (result.error) {
            console.error(`[translations] Failed to queue translations for post ${id}: ${result.error}`)
          } else {
            console.log(`[translations] Queued ${result.queued} translations for post ${id}: ${result.languages.join(', ')}`)
          }
        })
        .catch((err) => {
          console.error('[translations] Unexpected error queuing translations:', err)
        })

    }

    // Sync company mentions to post_company_mentions table (async, don't block response)
    if (content) {
      // Fetch queue item IDs for article-level tracking, then sync
      ;(async () => {
        try {
          const { data: postData } = await supabase
            .from('generated_posts')
            .select('pending_queue_item_ids')
            .eq('id', id)
            .single()
          const queueItemIds = postData?.pending_queue_item_ids as string[] | undefined
          const result = await syncPostCompanyMentions(id, content, queueItemIds)
          console.log(`[sync-companies] Synced ${result.companiesFound} companies in ${result.articlesWithCompanies} articles for post ${id}`)
        } catch (err) {
          console.error('[sync-companies] Sync failed:', err)
        }
      })()
    }

    // s. PATCH: aktiv revalidieren statt auf die 10-Minuten-ISR zu warten.
    await revalidatePostPaths(supabase, 'generated_posts', id)
    return NextResponse.json(data)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unbekannter Fehler' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'ID erforderlich' }, { status: 400 })
    }

    const supabase = createAdminClient()
    const { error } = await supabase
      .from('generated_posts')
      .delete()
      .eq('id', id)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unbekannter Fehler' },
      { status: 500 }
    )
  }
}
