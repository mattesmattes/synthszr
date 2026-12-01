/**
 * Article-Job service — the resumable state machine that turns a daily digest
 * into a draft post over multiple 15-min cron ticks (instead of one inline
 * 300s function call).
 *
 * Lifecycle (one phase per cron tick, state persisted in `article_jobs`):
 *   planning → writing(×n) → finalizing → lexicon → done
 *
 * `lexicon` runs behind `finalizing` because only `persistDraftPost` creates
 * the `generated_post_id` the glossary candidate list hangs off. A failure in
 * `lexicon` must never block the (already-finished) article — see the
 * try/catch there.
 *
 * The 05:30 cron enqueues a job (createArticleJob); every tick advances the
 * oldest open job by exactly ONE phase (advanceArticleJob) and persists the
 * result, so a crash/timeout resumes from the stored cursor on the next tick.
 *
 * Selection/vocabulary are shared with the manual /api/ghostwriter-queue flow
 * (selectAndEnrichItems / buildVocabularyContext in queue-article.ts) so the
 * two paths can never drift. Everything runs via createAdminClient() — this is
 * cron context with no session.
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { generateCoverImagesForPost } from '@/lib/images/cover-image'
import { ensureStockSynthszr } from '@/lib/stock-synthszr/warm'
import { collectTiptapText, extractCompanyTags } from '@/lib/synthszr/company-tags'
import { type AIModel } from '@/lib/claude/model-resolver'
import {
  planArticle,
  buildSectionContext,
  writeSectionsBatch,
  finalizeArticle,
  buildBundleWriteUnits,
  type ArticlePlan,
  type PipelineItem,
} from '@/lib/claude/ghostwriter-pipeline'
import { selectAndEnrichItems, buildVocabularyContext, toPipelineItem } from '@/lib/claude/queue-article'
import { createOrGetJob } from '@/lib/glossary/jobs/service'
import { normalizeArticlePlan } from '@/lib/claude/normalize-plan'
import { getModelForUseCase } from '@/lib/ai/model-config'
import { getMatcherTerms } from '@/lib/glossary/terms'
import { findGlossaryMentions, extractLexTags } from '@/lib/glossary/mentions'
import { identifyCandidates } from '@/lib/glossary/generate'
import { filterCandidates } from '@/lib/glossary/candidate-filter'
import { buildCandidateList } from '@/lib/glossary/candidates'
import { extractVisibleText } from '@/lib/posts/product-mentions'

// Re-exported so both job-creation paths below (and their tests) reach the
// ONE NewsQueueItem→PipelineItem conversion via lib/claude/queue-article.ts.
export { toPipelineItem }

type AdminClient = ReturnType<typeof createAdminClient>

/** Per-section reasoning effort — must match queue-article / ghostwriter-pipeline. */
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Stored job row (jsonb columns arrive loosely-typed from Supabase). */
interface ArticleJob {
  id: string
  digest_id: string | null
  source: string
  status: string
  phase: string | null
  model: string
  effort: Effort
  max_items: number
  vocabulary_intensity: number
  repo_intensity: number
  selected_items: PipelineItem[]
  used_item_ids: string[]
  plan: ArticlePlan | null
  written_sections: string[]
  cursor: number
  attempts: number
  max_attempts: number
  started_at: string | null
  generated_post_id: string | null
}

/**
 * Mirrors markTaskRun from app/api/cron/scheduled-tasks/route.ts — duplicated
 * locally (not imported from the route) so the service stays standalone.
 */
async function markTaskRun(supabase: AdminClient, taskKey: string) {
  const { error } = await supabase
    .from('settings')
    .upsert({
      key: `last_run_${taskKey}`,
      value: { timestamp: new Date().toISOString() },
    }, { onConflict: 'key' })
  if (error) {
    console.error(`[ArticleJobs] markTaskRun failed for ${taskKey}:`, error)
  }
}

/**
 * Höchstens so viele fehlgeschlagene Auto-Jobs je Digest. Der Scheduler legt
 * nach jedem Fehlschlag beim nächsten Tick einen neuen Job an (die Tagesmarke
 * setzt erst der fertige Post). Ohne Kappe lief das am 2026-11-17 den ganzen
 * Morgen: je Job zwölf Planungsversuche à 0,54 USD, alle am selben Fehler.
 */
export const MAX_FAILED_AUTO_JOBS = 3

/**
 * Enqueues an article job for a digest. Idempotent: no-op when a post or a
 * non-error job already exists for the digest, when MAX_FAILED_AUTO_JOBS jobs
 * for it already failed, or when no items are available.
 */
export async function createArticleJob(opts: {
  digestId: string
  maxItems: number
  model: string
  effort: string
  vocabularyIntensity: number
  repoIntensity: number
}): Promise<{ created: boolean; reason?: string }> {
  const supabase = createAdminClient()

  // Idempotency: a post or a non-error job for this digest already exists?
  const { data: existingPost } = await supabase
    .from('generated_posts')
    .select('id')
    .eq('digest_id', opts.digestId)
    .maybeSingle()
  if (existingPost) return { created: false, reason: 'post_exists' }

  const { data: existingJob } = await supabase
    .from('article_jobs')
    .select('id')
    .eq('digest_id', opts.digestId)
    .neq('status', 'error')
    .maybeSingle()
  if (existingJob) return { created: false, reason: 'job_exists' }

  const { count: failedJobs } = await supabase
    .from('article_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('digest_id', opts.digestId)
    .eq('status', 'error')
  if ((failedJobs ?? 0) >= MAX_FAILED_AUTO_JOBS) return { created: false, reason: 'too_many_failed_jobs' }

  // Select + enrich items (shared helper — same selection as the manual flow)
  const { pipelineItems, usedItemIds } = await selectAndEnrichItems({ maxItems: opts.maxItems, dedupeTopics: true })
  if (pipelineItems.length === 0) return { created: false, reason: 'no_items' }

  const { error } = await supabase.from('article_jobs').insert({
    digest_id: opts.digestId,
    status: 'pending',
    phase: 'planning',
    model: opts.model,
    effort: opts.effort,
    max_items: opts.maxItems,
    vocabulary_intensity: opts.vocabularyIntensity,
    repo_intensity: opts.repoIntensity,
    selected_items: pipelineItems,
    used_item_ids: usedItemIds,
  })
  if (error) return { created: false, reason: `insert_failed: ${error.message}` }

  return { created: true }
}

/**
 * Enqueues a MANUAL article job (admin "AI Artikel generieren" button). Unlike
 * the auto path this has no digest (source='manual', digest_id=null), uses the
 * human's exact selection (no topic-dedup), and is driven by the browser polling
 * advanceArticleJob(jobId) — the 15-min cron only picks it up as a fallback.
 * Returns the new job id so the client can drive + poll it.
 */
export async function createManualArticleJob(opts: {
  queueItemIds?: string[]
  useSelected?: boolean
  maxItems: number
  fillFromBalanced?: boolean
  model: string
  effort: string
  vocabularyIntensity: number
  repoIntensity: number
}): Promise<{ jobId: string; itemCount: number } | { error: string }> {
  const supabase = createAdminClient()

  const { pipelineItems, usedItemIds } = await selectAndEnrichItems({
    queueItemIds: opts.queueItemIds,
    useSelected: opts.useSelected ?? true,
    maxItems: opts.maxItems,
    fillFromBalanced: opts.fillFromBalanced ?? false,
  })
  if (pipelineItems.length === 0) return { error: 'no_items' }

  const { data, error } = await supabase
    .from('article_jobs')
    .insert({
      digest_id: null,
      source: 'manual',
      status: 'pending',
      phase: 'planning',
      model: opts.model,
      effort: opts.effort,
      max_items: opts.maxItems,
      vocabulary_intensity: opts.vocabularyIntensity,
      repo_intensity: opts.repoIntensity,
      selected_items: pipelineItems,
      used_item_ids: usedItemIds,
    })
    .select('id')
    .single()
  if (error) return { error: `insert_failed: ${error.message}` }

  return { jobId: data.id, itemCount: pipelineItems.length }
}

/** A job counts as actively leased (and off-limits to other drivers) if it was
 *  claimed or heartbeated within this window. Must exceed Vercel maxDuration (800s)
 *  so a slow 64k-token planning or writing call can never be stolen mid-flight. */
export const LEASE_STALE_MS = 15 * 60 * 1000

/**
 * Oldest open (pending|processing) job the cron may advance — EXCLUDING jobs a
 * browser is actively driving (last_advanced_at within LEASE_STALE_MS). Without
 * this the cron raced the manual browser polling on the same row (double work,
 * inconsistent phase, undefined-field crashes). Tab closed → stamp goes stale →
 * the job becomes eligible here and the cron resumes it as a fallback.
 */
export async function getNextOpenJob(): Promise<ArticleJob | null> {
  const supabase = createAdminClient()
  const staleBefore = new Date(Date.now() - LEASE_STALE_MS).toISOString()
  const { data } = await supabase
    .from('article_jobs')
    .select('*')
    .in('status', ['pending', 'processing'])
    .or(`last_advanced_at.is.null,last_advanced_at.lt.${staleBefore}`)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as ArticleJob | null) ?? null
}

/** A specific job by id (for browser-driven manual advance + status polling). */
async function getJobById(id: string): Promise<ArticleJob | null> {
  const supabase = createAdminClient()
  const { data } = await supabase.from('article_jobs').select('*').eq('id', id).maybeSingle()
  return (data as ArticleJob | null) ?? null
}

/**
 * Zahl der Sektionen, die die Schreibphase tatsächlich produziert.
 *
 * NICHT die Item-Anzahl: buildBundleWriteUnits fasst alle 'topic'-Items zu EINER
 * Sektion zusammen und alle 'recap' ebenfalls (Artikel-Bündelung). `cursor`
 * zählt diese Write-Units, also muss `total` dieselbe Einheit verwenden — sonst
 * bleibt die Fortschrittsanzeige bei "7 von 10" stehen, obwohl die Phase mit
 * cursor === units.length abgeschlossen ist, und sieht wie ein Abbruch aus.
 * Genau diese Verwechslung ("35 von 38") kostete bei Befund B eine
 * Diagnoserunde.
 *
 * Ohne Plan (planning-Phase) sind die Units noch nicht bestimmbar; dort ist die
 * Item-Anzahl die einzige verfügbare Schätzung und besser als 0.
 */
function countWriteUnits(job: ArticleJob): number {
  const itemCount = job.selected_items?.length ?? 0
  if (!job.plan || itemCount === 0) return itemCount
  try {
    const plan = normalizeArticlePlan(job.plan, itemCount)
    const orderedItems = plan.ordering
      .map((idx: number) => job.selected_items[idx - 1])
      .filter(Boolean) as PipelineItem[]
    return buildBundleWriteUnits(orderedItems, plan).length
  } catch (err) {
    // Eine Fortschrittsanzeige darf den Status-Poll nicht scheitern lassen —
    // ein driftender Plan (s. normalizeArticlePlan) würde sonst die ganze
    // Statusabfrage killen, von der die Editor-UI abhängt.
    console.error('[ArticleJobs] countWriteUnits fehlgeschlagen, nutze Item-Anzahl:', err)
    return itemCount
  }
}

/**
 * Lightweight status for client polling: phase, progress, and the resulting
 * draft id once done. `total` is the section count, `cursor` how many are written.
 */
export async function getArticleJobStatus(jobId: string): Promise<{
  status: string
  phase: string | null
  cursor: number
  total: number
  generatedPostId: string | null
  error: string | null
} | null> {
  const job = await getJobById(jobId)
  if (!job) return null
  const supabase = createAdminClient()
  const { data: row } = await supabase
    .from('article_jobs')
    .select('generated_post_id')
    .eq('id', jobId)
    .maybeSingle()
  return {
    status: job.status,
    phase: job.phase,
    cursor: job.cursor ?? 0,
    total: countWriteUnits(job),
    generatedPostId: (row?.generated_post_id as string | null) ?? null,
    error: job.status === 'error' ? (job as unknown as { error_message?: string }).error_message ?? 'unknown' : null,
  }
}

/** Marks a job as permanently failed. */
export async function markJobError(id: string, message: string): Promise<void> {
  const supabase = createAdminClient()
  await supabase
    .from('article_jobs')
    .update({
      status: 'error',
      error_message: message.slice(0, 500),
      completed_at: new Date().toISOString(),
    })
    .eq('id', id)
}

function hasMatchedRow(data: unknown): boolean {
  return Boolean(data) && (!Array.isArray(data) || data.length > 0)
}

/** Vergleicht zwei ISO-8601-Zeitpunkte unabhängig vom Format (`Z` vs. `+00:00`, gekürzte Nachkommastellen). */
function sameInstant(a: string, b: string): boolean {
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta === tb : a === b
}

/**
 * Inserts the assembled markdown as a draft generated_post. Mirrors the manual
 * saveAsDraft flow (parse frontmatter → markdown→TipTap → URL sanitize).
 * Returns the new post id.
 */
async function persistDraftPost(supabase: AdminClient, job: ArticleJob, fullMarkdown: string): Promise<string> {
  if (job.generated_post_id) {
    console.log(`[ArticleJobs] persistDraftPost: job already has post (${job.generated_post_id}), reusing`)
    return job.generated_post_id
  }

  const { parseArticleContent, generateSlug, stripHtmlComments } = await import('@/lib/utils/parse-article-content')
  const { sanitizeTiptapUrls } = await import('@/lib/utils/url-verifier')
  const { buildUniqueSlug } = await import('@/lib/article-jobs/unique-slug')

  // Idempotency: a previous finalize tick may have inserted the draft and then
  // timed out before persisting status=done, leaving the job 'processing'. On the
  // next tick we'd otherwise insert a SECOND draft and collide on the unique slug.
  // Reuse the existing draft for this digest instead of re-inserting (only when digest_id is non-null).
  if (job.digest_id) {
    const { data: existingDraft } = await supabase
      .from('generated_posts')
      .select('id')
      .eq('digest_id', job.digest_id)
      .eq('status', 'draft')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (existingDraft) {
      console.log(`[ArticleJobs] persistDraftPost: draft for digest already exists (${existingDraft.id}), reusing`)
      return existingDraft.id
    }
  }

  const { metadata, body } = parseArticleContent(fullMarkdown)
  const title = metadata.title || `Artikel`

  const { markdownToTiptapServer } = await import('@/lib/utils/markdown-to-tiptap-server')
  let tiptap = await markdownToTiptapServer(body)

  // Embed queue item IDs into H2 headings for stable thumbnail matching (mirrors
  // the manual saveAsDraft flow). Best-effort — failure must not block the draft.
  if (job.used_item_ids?.length) {
    try {
      const { embedQueueItemIds } = await import('@/lib/utils/embed-queue-ids')
      const { data: queueItems } = await supabase
        .from('news_queue')
        .select('id, title, content')
        .in('id', job.used_item_ids)
      if (queueItems?.length) tiptap = embedQueueItemIds(tiptap, queueItems)
    } catch (err) {
      console.error('[ArticleJobs] embedQueueItemIds failed (non-fatal):', err)
    }
  }

  const { content, changes } = sanitizeTiptapUrls(tiptap)
  if (changes.length) tiptap = content as Record<string, unknown>

  // Unique slug: generateSlug is deterministic, so a duplicate/near-identical
  // title would violate idx_generated_posts_slug_unique and fail the insert.
  const slug = await buildUniqueSlug(
    metadata.slug || generateSlug(title),
    async (s) => {
      const { data } = await supabase.from('generated_posts').select('id').eq('slug', s).maybeSingle()
      return !!data
    },
  )

  const { data: newPost, error } = await supabase
    .from('generated_posts')
    .insert({
      digest_id: job.digest_id,
      title,
      slug,
      excerpt: metadata.excerpt || null,
      category: metadata.category || 'AI & Tech',
      content: JSON.stringify(tiptap),
      // Ohne Heading-Marker zählen — jeder HTML-Kommentar zählte sonst als drei
      // Wörter (BEFUND 2026-10-06, jede H2 trägt seit Task 9 einen).
      word_count: stripHtmlComments(body).split(/\s+/).length,
      status: 'draft',
      ai_model: job.model,
      pending_queue_item_ids: job.used_item_ids?.length ? job.used_item_ids : [],
    })
    .select('id')
    .single()

  if (error) throw new Error(`insert failed: ${error.message}`)

  // BETREIBER-VORGABE 2026-08-14: „jeder draft eines posts soll zu einer
  // begriffs-extraktion und generierung führen".
  //
  // Der Entwurf steht — jetzt die Lexikon-Läufe anstoßen, damit die Begriffe
  // BEREIT sind, wenn der Artikel freigegeben wird. Vorher lief die Extraktion
  // erst nach der Freigabe: Der Artikel ging ohne Verlinkung online und bekam
  // sie erst beim nächsten Lauf.
  //
  // Fehler hier dürfen den Artikel NICHT scheitern lassen — er ist geschrieben
  // und gespeichert. Ein nicht angelegter Lexikon-Lauf ist ein Nachteil, ein
  // verlorener Artikel wäre ein Schaden.
  try {
    // createOrGetJob ist idempotent (glossary_jobs_one_open_per_kind): Läuft
    // schon ein Lauf dieser Art, wird er zurückgegeben statt ein zweiter
    // angelegt.
    await createOrGetJob(supabase, 'extract')
    await createOrGetJob(supabase, 'generate')
  } catch (e) {
    console.error('[ArticleJob] Lexikon-Laeufe nicht anstossbar:', e instanceof Error ? e.message : e)
  }

  return newPost.id
}

/**
 * Advances the oldest open job by exactly ONE phase and persists the result.
 * Returns a short status string. Tick-level errors leave the job 'processing'
 * (resumes next tick); only attempts ≥ max_attempts trips it into 'error'.
 */
export async function advanceArticleJob(jobId?: string): Promise<string> {
  const supabase = createAdminClient()
  // With jobId the browser drives one specific (manual) job; without it the cron
  // advances the oldest open job — covers auto-posts and stalled manual jobs.
  const job = jobId ? await getJobById(jobId) : await getNextOpenJob()
  if (!job) return 'no_job'
  if (job.status !== 'pending' && job.status !== 'processing') return job.status

  if (job.attempts >= job.max_attempts) {
    await markJobError(job.id, 'max_attempts exceeded')
    return 'error_max_attempts'
  }

  const startedAt = Date.now()
  const claimAt = new Date(startedAt).toISOString()
  let currentClaimAt = claimAt
  // Claim per Compare-and-Set (2026-10-19): der Lease (last_advanced_at) wird nur
  // gesetzt, wenn gerade keiner läuft — null oder älter als LEASE_STALE_MS.
  // Seit der Server den Job allein treibt (Minuten-Cron UND 15-Minuten-
  // Scheduler rufen advanceArticleJob), könnten zwei Treiber denselben Job
  // gleichzeitig vorantreiben; ein verlorener Claim ist kein Fehler. Am Ende
  // jeder erfolgreichen Phase wird der Lease wieder freigegeben (null), damit
  // der nächste Tick sofort weitermacht.
  const staleBefore = new Date(startedAt - LEASE_STALE_MS).toISOString()
  const { data: claimed } = await supabase
    .from('article_jobs')
    .update({
      status: 'processing',
      attempts: job.attempts + 1,
      started_at: job.started_at ?? new Date().toISOString(),
      last_advanced_at: claimAt,
    })
    .eq('id', job.id)
    .in('status', ['pending', 'processing'])
    .or(`last_advanced_at.is.null,last_advanced_at.lt.${staleBefore}`)
    .select('id')
  if (!claimed || (Array.isArray(claimed) && claimed.length === 0)) return 'claimed_elsewhere'

  try {
    if (job.phase === 'planning') {
      const planningModel = (await getModelForUseCase('article_planning')) as AIModel
      const plan = await planArticle(job.selected_items, planningModel)
      const { data: updated } = await supabase
        .from('article_jobs')
        .update({ plan, phase: 'writing', cursor: 0, written_sections: [], last_advanced_at: null })
        .eq('id', job.id)
        .eq('phase', 'planning')
        .eq('last_advanced_at', currentClaimAt)
        .select('id')
      if (!hasMatchedRow(updated)) {
        console.warn(`[ArticleJobs] Lease lost during planning for job ${job.id} — discarding stale plan`)
        return 'lease_lost'
      }
      return 'planned'
    }

    if (job.phase === 'writing') {
      if (!job.plan) {
        await markJobError(job.id, 'writing phase without plan')
        return 'error_no_plan'
      }
      // Heal a drifted/malformed plan (e.g. ordering as objects, missing
      // headings map) that may already be persisted from the planning phase.
      const plan = normalizeArticlePlan(job.plan, job.selected_items.length)
      const orderedItems = plan.ordering
        .map((idx: number) => job.selected_items[idx - 1])
        .filter(Boolean) as PipelineItem[]
      const { vocabularyContext } = await buildVocabularyContext(job.vocabulary_intensity)
      const ctx = await buildSectionContext(job.selected_items, plan, vocabularyContext)
      // Proofread runs per-section here (resumable) instead of one full-article
      // proofread in finalize that exceeded the 300s limit on long articles.
      const proofreadModel = (await getModelForUseCase('proofreading')) as AIModel
      const prevWritten = job.written_sections ?? []
      let leaseLost = false
      const res = await writeSectionsBatch(
        orderedItems,
        plan,
        ctx,
        job.cursor,
        job.model as AIModel,
        job.effort,
        150_000,
        startedAt,
        proofreadModel,
        // Persist after each batch → the client's status poll shows live progress + renew lease heartbeat.
        async (nextCursor, newSections) => {
          const nextBeat = new Date(Math.max(Date.now(), Date.parse(currentClaimAt) + 1)).toISOString()
          const { data: batchUpdated } = await supabase
            .from('article_jobs')
            .update({ written_sections: [...prevWritten, ...newSections], cursor: nextCursor, last_advanced_at: nextBeat })
            .eq('id', job.id)
            .eq('phase', 'writing')
            .eq('last_advanced_at', currentClaimAt)
            .select('id')
          if (!hasMatchedRow(batchUpdated)) {
            console.warn(`[ArticleJobs] Lease lost during writing batch for job ${job.id} — aborting`)
            leaseLost = true
            return false
          }
          currentClaimAt = nextBeat
          return true
        },
        job.repo_intensity,
      )
      if (leaseLost) return 'lease_lost'
      const written = [...prevWritten, ...res.sections]
      const { data: updated } = await supabase
        .from('article_jobs')
        .update({
          written_sections: written,
          cursor: res.nextCursor,
          phase: res.done ? 'finalizing' : 'writing',
          last_advanced_at: null,
        })
        .eq('id', job.id)
        .eq('phase', 'writing')
        .eq('last_advanced_at', currentClaimAt)
        .select('id')
      if (!hasMatchedRow(updated)) {
        console.warn(`[ArticleJobs] Lease lost at end of writing for job ${job.id}`)
        return 'lease_lost'
      }
      return res.done ? 'writing_done' : 'writing_progress'
    }

    if (job.phase === 'finalizing') {
      if (!job.plan) {
        await markJobError(job.id, 'finalizing phase without plan')
        return 'error_no_plan'
      }
      const plan = normalizeArticlePlan(job.plan, job.selected_items.length)
      const { vocabulary } = await buildVocabularyContext(job.vocabulary_intensity)
      // Only metadataBlock is needed here; vocabularyContext and 3-day recent coverage are irrelevant for finalize.
      const ctx = await buildSectionContext(job.selected_items, plan, undefined, { includeRecentSections: false })
      const fullMarkdown = await finalizeArticle(
        ctx.metadataBlock,
        job.written_sections ?? [],
        job.model as AIModel,
        vocabulary,
      )
      const { data: fresh } = await supabase
        .from('article_jobs')
        .select('phase, last_advanced_at, generated_post_id')
        .eq('id', job.id)
        .maybeSingle()
      const freshRow = fresh as { phase?: string | null; last_advanced_at?: string | null; generated_post_id?: string | null } | null
      if (freshRow && (freshRow.phase !== 'finalizing' || (freshRow.last_advanced_at && !sameInstant(freshRow.last_advanced_at, currentClaimAt)))) {
        console.warn(`[ArticleJobs] Lease lost before persistDraftPost for job ${job.id} — skipping insert`)
        return 'lease_lost'
      }
      const jobForPersist = freshRow?.generated_post_id
        ? { ...job, generated_post_id: freshRow.generated_post_id }
        : job
      const postId = await persistDraftPost(supabase, jobForPersist, fullMarkdown)
      await markTaskRun(supabase, 'post_generation')
      // NICHT status: 'done' — die lexicon-Phase (unten) schließt den Job ab.
      // Sie braucht die hier gerade erzeugte postId, um die Kandidatenliste an
      // pending_glossary_terms zu hängen; deshalb kann sie nicht vorher laufen.
      const { data: updated } = await supabase
        .from('article_jobs')
        .update({ phase: 'lexicon', generated_post_id: postId, last_advanced_at: null })
        .eq('id', job.id)
        .eq('phase', 'finalizing')
        .eq('last_advanced_at', currentClaimAt)
        .select('id')
      if (!hasMatchedRow(updated)) {
        console.warn(`[ArticleJobs] Lease lost after persistDraftPost for job ${job.id}`)
        return 'lease_lost'
      }
      return 'finalized'
    }

    if (job.phase === 'lexicon') {
      try {
        const { data: postRow } = await supabase
          .from('generated_posts')
          .select('content')
          .eq('id', job.generated_post_id!)
          .maybeSingle()
        const rawContent = postRow?.content as unknown
        // Mirrors the parsing in the edit page's loadPost() — content can arrive
        // either as a JSON string or already-parsed, depending on the caller.
        const content = typeof rawContent === 'string' ? JSON.parse(rawContent) : rawContent

        if (content) {
          const terms = await getMatcherTerms('de')
          // Abschluss-Review, Befund B: getMatcherTerms('de') signalisiert
          // einen Lesefehler der Begriffsliste seit dem Fix in terms.ts mit
          // `null` (vorher `[]`, ununterscheidbar von "keine veröffentlichten
          // Begriffe"). Ein `?? []` würde jeden {lex:Begriff}, der auf einen
          // bereits veröffentlichten Begriff zeigt, als NEUEN Kandidaten
          // vormerken. Seit der Entkopplung (2026-08-04) kostet das hier
          // nichts mehr — aber der falsche Kandidat landet in der Freigabe,
          // und bestätigt ihn der Operator, scheitert der Insert am
          // slug-Unique-Constraint, nachdem Content-Call und Bild bezahlt sind.
          // Werfen statt degradieren: der bestehende catch unten loggt, der
          // Artikel bleibt fertig, nur die Kandidatenliste bleibt unangetastet
          // statt falsch überschrieben.
          if (terms === null) {
            throw new Error('[ArticleJobs] getMatcherTerms(de) fehlgeschlagen — Lexikon-Phase abgebrochen')
          }
          const tagged = extractLexTags(content)
          const visibleText = extractVisibleText(content)
          const matched = findGlossaryMentions(visibleText, terms)
          const freshRaw = await identifyCandidates(visibleText, terms.map((t) => t.slug))
          // ZWEITE INSTANZ, wie im Artikel-Crawl: identifyCandidates urteilt im
          // Kontext DIESES Artikels, und dort wirkt ein Allgemeinwort
          // erklärungsbedürftig („Testumgebung", „Übernahme", „Vorstandschef" —
          // Betreiber-Befund 2026-08-12). Ohne diesen Schritt landet der
          // Fehlgriff in der Freigabe des Tagespostens, und bestätigt ihn
          // jemand, kostet er einen vollen Generierungslauf.
          //
          // Nur `fresh` prüfen: `tagged` sind ausdrückliche {lex:…}-Anweisungen
          // des Autors und `matched` bereits vorhandene Begriffe — beide sind
          // gesetzt, nicht geraten.
          const { keep: fresh } = await filterCandidates(freshRaw)
          const candidates = await buildCandidateList(supabase, terms, tagged, matched, fresh)

          await supabase
            .from('generated_posts')
            .update({ pending_glossary_terms: candidates })
            .eq('id', job.generated_post_id)
        }
      } catch (err) {
        // Der Artikel ist fertig — eine fehlgeschlagene Begriffssuche darf ihn
        // nicht blockieren. Der Editor zeigt dann einfach keine Kandidaten.
        console.error('[ArticleJobs] lexicon phase failed:', err)
      }
      // Assets (2026-10-19): Cover-Bild und Ratings-Vorwärmung stieß bisher der
      // Browser nach dem Abschluss an; seit der Job im Hintergrund fertig wird,
      // passiert es hier — best-effort wie die Begriffssuche.
      await runAssets(supabase, job)
      const { data: updated } = await supabase
        .from('article_jobs')
        .update({ status: 'done', phase: null, completed_at: new Date().toISOString(), last_advanced_at: null })
        .eq('id', job.id)
        .eq('phase', 'lexicon')
        .eq('last_advanced_at', currentClaimAt)
        .select('id')
      if (!hasMatchedRow(updated)) {
        console.warn(`[ArticleJobs] Lease lost at end of lexicon for job ${job.id}`)
        return 'lease_lost'
      }
      return 'lexicon_done'
    }

    return 'unknown_phase'
  } catch (err) {
    // Tick error: leave the job 'processing' so the next tick resumes from the
    // stored cursor. attempts (incremented above) guards against an infinite
    // loop — the max_attempts check at the top eventually trips it to 'error'.
    // Persist the message (status stays 'processing') for debuggability.
    const msg = err instanceof Error ? (err.stack || err.message) : String(err)
    console.error('[ArticleJobs] advance error:', err)
    await supabase
      .from('article_jobs')
      .update({ error_message: msg.slice(0, 1000) })
      .eq('id', job.id)
      .eq('last_advanced_at', currentClaimAt)
    return 'tick_error'
  }
}

/**
 * Nacharbeiten nach dem fertigen Entwurf (Schritt „Assets“ der lexicon-Phase):
 * Ratings aller {Company}-Tags vorwärmen (stock_synthszr_cache, damit die
 * Vote-Badges beim ersten Öffnen stehen) und das Cover aus dem Inhalt des
 * ersten Items erzeugen — dieselben zwei Aufrufe, die die Seite „AI Artikel
 * erstellen“ bis 2026-10-19 aus dem Browser abfeuerte. Jeder Teil fängt seine
 * Fehler selbst: der Artikel ist fertig, ein fehlendes Bild blockiert ihn nicht.
 * Premarket-Firmen werden nicht vorgewärmt — ihre Daten holt das Badge beim
 * Anzeigen von glitch.green, der frühere Aufruf wärmte nur einen Cache.
 */
async function runAssets(supabase: ReturnType<typeof createAdminClient>, job: ArticleJob): Promise<void> {
  const postId = job.generated_post_id
  if (!postId) return

  try {
    const { data: post } = await supabase.from('generated_posts').select('content').eq('id', postId).maybeSingle()
    const raw = (post as { content?: unknown } | null)?.content
    const text = collectTiptapText(typeof raw === 'string' ? JSON.parse(raw) : raw)
    const { public: companies } = extractCompanyTags(text)
    if (companies.length > 0) {
      const results = await Promise.allSettled(companies.map((company) => ensureStockSynthszr({ company })))
      const failed = results.filter((r) => r.status === 'rejected').length
      console.log(`[ArticleJobs] assets: Ratings für ${companies.length} Firmen vorgewärmt${failed ? `, ${failed} fehlgeschlagen` : ''}`)
    }
  } catch (err) {
    console.error('[ArticleJobs] assets: Ratings fehlgeschlagen (non-fatal):', err)
  }

  try {
    const first = job.selected_items?.[0] as { content?: string | null; title?: string | null } | undefined
    const newsText = String(first?.content || first?.title || '').trim().slice(0, 2000)
    if (newsText.length >= 10) {
      const r = await generateCoverImagesForPost({ postId, newsText })
      if (!r.ok) console.error('[ArticleJobs] assets: Cover fehlgeschlagen (non-fatal):', r.error)
    }
  } catch (err) {
    console.error('[ArticleJobs] assets: Cover fehlgeschlagen (non-fatal):', err)
  }
}

export interface LatestManualJob {
  jobId: string
  createdAt: string | null
  status: string
  phase: string | null
  cursor: number
  total: number
  generatedPostId: string | null
  error: string | null
}

/**
 * Jüngster manueller Job der letzten Stunden — damit die Seite „AI Artikel
 * erstellen“ nach dem Wiederöffnen (iOS, Tab war im Hintergrund) den laufenden
 * oder gerade fertigen Job wieder anzeigt statt einer leeren Maske.
 */
export async function getLatestManualJob(maxAgeMs: number = 6 * 60 * 60 * 1000): Promise<LatestManualJob | null> {
  const supabase = createAdminClient()
  const since = new Date(Date.now() - maxAgeMs).toISOString()
  const { data } = await supabase
    .from('article_jobs')
    .select('*')
    .eq('source', 'manual')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!data) return null
  const job = data as ArticleJob & { created_at?: string; error_message?: string | null }
  return {
    jobId: job.id,
    createdAt: job.created_at ?? null,
    status: job.status,
    phase: job.phase,
    cursor: job.cursor ?? 0,
    total: countWriteUnits(job),
    generatedPostId: job.generated_post_id ?? null,
    error: job.status === 'error' ? (job.error_message ?? 'unknown') : null,
  }
}

