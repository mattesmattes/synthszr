import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { runSynthesisPipelineWithProgress } from '@/lib/synthesis/pipeline'
import { runWebcrawlWatchlist } from '@/lib/webcrawl/crawler'
import { processNewsletters } from '@/lib/newsletter/processor'
import { processAnalysis } from '@/lib/analysis/processor'
import { expireOldItems as expireOldQueueItems, resetStuckSelectedItems, syncPublishedPostsQueueItems } from '@/lib/news-queue/service'
import { MAX_DIGEST_SECTIONS, MIN_ANALYSIS_LENGTH } from '@/lib/constants/thresholds'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { getModelForUseCase } from '@/lib/ai/model-config'
import { isStepComplete, dependencyGate, analysisGate, digestInsertOutcome } from '@/lib/scheduler/gating'
import { DEFAULT_SCHEDULE_TIMEZONE, dayKeys, isValidTimeZone, localClock, localDay } from '@/lib/scheduler/clock'
import { SITE_URL } from '@/lib/seo/site'

export const runtime = 'nodejs'
export const maxDuration = 800 // 13 minutes max (Vercel Pro limit)

interface ScheduleConfig {
  /** IANA-Zone, in der alle Uhrzeiten unten gelten (2026-10-18); fehlt → Europe/Berlin. */
  timezone?: string
  newsletterFetch: {
    enabled: boolean
    hour: number
    minute: number
    // Legacy support
    hours?: number[]
  }
  webcrawlFetch: {
    enabled: boolean
    hour: number
    minute: number
  }
  dailyAnalysis: {
    enabled: boolean
    hour: number
    minute: number
  }
  postGeneration: {
    enabled: boolean
    hour: number
    minute: number
    maxItems?: number
    effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  }
  newsletterSend?: {
    enabled: boolean
    hour: number
    minute: number
  }
}

// Uhrzeiten in der Zeitplan-Zone (schedule_config.timezone, Default Europe/Berlin), Vergleich gegen localClock
const DEFAULT_SCHEDULE: ScheduleConfig = {
  newsletterFetch: { enabled: true, hour: 4, minute: 0 },    // 04:00 MEZ
  webcrawlFetch:   { enabled: true, hour: 4, minute: 30 },   // 04:30 MEZ
  dailyAnalysis:   { enabled: true, hour: 5, minute: 0 },    // 05:00 MEZ
  postGeneration:  { enabled: false, hour: 9, minute: 0, maxItems: MAX_DIGEST_SECTIONS },
  newsletterSend:  { enabled: false, hour: 9, minute: 30 },
}

// Helper to check if current time matches a schedule (within 10 min window)
function isTimeMatch(hour: number, minute: number, currentHour: number, currentMinute: number): boolean {
  // Catch-up statt 10-Min-Fenster: geplante Zeit heute erreicht/überschritten.
  // Kombiniert mit hasRunToday läuft die Task einmal täglich beim ersten Tick
  // nach der Zeit — robust gegen Vercel-Cron-Drift (das frühere Fenster verpasste
  // gedriftete Ticks und übersprang die Task lautlos für den ganzen Tag).
  return currentHour > hour || (currentHour === hour && currentMinute >= minute)
}

/** Lief die Task heute schon (Datum in der Zeitplan-Zone)? Verhindert Mehrfachläufe, obwohl
 *  isTimeMatch nach der geplanten Zeit ganztägig true bleibt. */
async function hasRunToday(supabase: ReturnType<typeof createAdminClient>, taskKey: string, tz: string): Promise<boolean> {
  const { data } = await supabase.from('settings').select('value').eq('key', `last_run_${taskKey}`).single()
  if (!data?.value?.timestamp) return false
  return localDay(new Date(data.value.timestamp), tz) === localDay(new Date(), tz)
}

async function markTaskRun(supabase: ReturnType<typeof createAdminClient>, taskKey: string) {
  const { error } = await supabase
    .from('settings')
    .upsert({
      key: `last_run_${taskKey}`,
      value: { timestamp: new Date().toISOString() },
    }, { onConflict: 'key' })
  if (error) {
    console.error(`[Scheduler] markTaskRun failed for ${taskKey}:`, error)
  }
}

export async function GET(request: NextRequest) {
  // Verify cron authentication (secure - no dev bypass by default)
  const authResult = verifyCronAuth(request)
  if (!authResult.authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const supabase = createAdminClient()
  const now = new Date()
  const schedulerStartedAt = Date.now()

  const requestUrl = new URL(request.url)
  // Use canonical server origin instead of trusting the incoming Host header when attaching CRON_SECRET
  const baseUrl = process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : SITE_URL

  const { searchParams } = requestUrl
  // mode=newsletter: only newsletter fetch (04:00 MEZ cron)
  // runAll=true: all tasks sequentially (manual trigger via admin UI, bypasses time checks)
  const runAll = searchParams.get('runAll') === 'true'
  const forceRun = searchParams.get('force') === 'true' // Bypass hasRunRecently checks

  // Get schedule config
  const { data: configData } = await supabase
    .from('settings')
    .select('value')
    .eq('key', 'schedule_config')
    .single()

  const savedConfig = configData?.value || {}
  const config: ScheduleConfig = {
    ...DEFAULT_SCHEDULE,
    ...savedConfig,
    // Ensure webcrawlFetch exists even if old DB config pre-dates this field
    webcrawlFetch: savedConfig.webcrawlFetch ?? DEFAULT_SCHEDULE.webcrawlFetch,
  }

  // Die Uhrzeiten der Settings gelten in der konfigurierten Zone (DST-sicher);
  // ein ungültiger Name fällt auf Berlin zurück statt die Kette anzuhalten.
  const tz = isValidTimeZone(config.timezone) ? config.timezone : DEFAULT_SCHEDULE_TIMEZONE
  const { hour: currentHour, minute: currentMinute } = localClock(now, tz)

  console.log(`[Scheduler] Running at ${currentHour}:${String(currentMinute).padStart(2, '0')} ${tz} (${now.getUTCHours()}:${String(now.getUTCMinutes()).padStart(2, '0')} UTC)${runAll ? ' [runAll]' : ''}${forceRun ? ' [force]' : ''}`)

  const results: Record<string, string> = {}

  // Newsletter Fetch
  if (config.newsletterFetch.enabled) {
    const fetchHour = config.newsletterFetch.hour ?? config.newsletterFetch.hours?.[0] ?? 4
    const fetchMinute = config.newsletterFetch.minute ?? 0
    const shouldRun = runAll || isTimeMatch(fetchHour, fetchMinute, currentHour, currentMinute)
    const recentlyRan = !forceRun && await hasRunToday(supabase, 'newsletter_fetch', tz)
    if (shouldRun && !recentlyRan) {
      console.log('[Scheduler] Running newsletter fetch...')
      try {
        // Run in-process like webcrawl — avoids cross-origin redirect auth-stripping
        // and 401 deployment-protection issues that silently killed HTTP subrequests.
        const fetchResult = await processNewsletters()
        console.log('[Scheduler] Newsletter fetch completed:', fetchResult.message ?? `${fetchResult.processed ?? 0} newsletters, ${fetchResult.articles ?? 0} articles`)
        // Nur abhaken, wenn tatsaechlich Mails ankamen. Am 2026-08-23 lief der
        // Abruf um 03:46 ins Leere (Newsletter kamen erst gegen 07:00), galt
        // trotzdem als erledigt — und sperrte damit jeden weiteren Versuch des
        // Tages. Ohne Quellmaterial fiel die Tagesanalyse aus und mit ihr der
        // Artikel. Jetzt bleibt der Schritt offen und wiederholt sich, bis Post da ist.
        const fetchDone = isStepComplete({ success: fetchResult.success, produced: fetchResult.articles })
        if (fetchDone) await markTaskRun(supabase, 'newsletter_fetch')
        results.newsletterFetch = fetchDone
          ? 'completed'
          : (fetchResult.success ? 'waiting_for_mail' : 'error')
        if (fetchResult.processed !== undefined) results.newslettersFetched = fetchResult.processed.toString()
        if (fetchResult.articles !== undefined) results.articlesExtracted = fetchResult.articles.toString()
      } catch (error) {
        console.error('[Scheduler] Newsletter fetch error:', error)
        results.newsletterFetch = 'error'
      }
    } else {
      results.newsletterFetch = recentlyRan ? 'already_ran' : 'not_scheduled'
    }
  }

  // WebCrawl Fetch
  if (config.webcrawlFetch.enabled) {
    const shouldRun = runAll || isTimeMatch(config.webcrawlFetch.hour, config.webcrawlFetch.minute, currentHour, currentMinute)
    const recentlyRan = !forceRun && await hasRunToday(supabase, 'webcrawl_fetch', tz)
    if (shouldRun && !recentlyRan) {
      console.log('[Scheduler] Running webcrawl fetch...')
      try {
        const crawlReport = await runWebcrawlWatchlist()
        console.log(
          `[Scheduler] WebCrawl v2 completed: ${crawlReport.sourcesProcessed}/${crawlReport.totalSources} sources, ${crawlReport.totalSaved} saved, ${crawlReport.totalQueued} queued`,
        )
        const crawlDone = isStepComplete({
          success: crawlReport.totalErrors < crawlReport.sourcesProcessed || crawlReport.totalSaved > 0,
          produced: crawlReport.totalSaved,
        })
        if (crawlDone) await markTaskRun(supabase, 'webcrawl_fetch')
        results.webcrawlFetch = crawlDone
          ? 'completed'
          : (crawlReport.totalErrors === 0 ? 'waiting_for_articles' : 'error')
        results.webcrawlArticles = crawlReport.totalSaved.toString()
      } catch (error) {
        console.error('[Scheduler] WebCrawl fetch error:', error)
        results.webcrawlFetch = 'error'
      }
    } else {
      results.webcrawlFetch = recentlyRan ? 'already_ran' : 'not_scheduled'
    }
  }

  // Daily Analysis + News-Synthese
  if (config.dailyAnalysis.enabled) {
    const shouldRun = runAll || isTimeMatch(config.dailyAnalysis.hour, config.dailyAnalysis.minute, currentHour, currentMinute)
    const recentlyRan = !forceRun && await hasRunToday(supabase, 'daily_analysis', tz)
    const fetchGate = analysisGate({ fetchEnabled: config.newsletterFetch.enabled, fetchState: results.newsletterFetch })
    if (shouldRun && !recentlyRan && fetchGate === 'waiting') {
      // Keine Tagesmarke: der naechste Tick versucht es erneut. Ohne dieses
      // Warten lief die Analyse am 2026-11-07 mit Vortagsmaterial los.
      console.log(`[Scheduler] Daily analysis waits for newsletter fetch (${results.newsletterFetch})`)
      results.dailyAnalysis = 'waiting_for_fetch'
    } else if (shouldRun && !recentlyRan) {
      console.log('[Scheduler] Triggering daily analysis and synthesis...')
      try {
        const digestResult = await runDailyAnalysisAndSynthesis(supabase, baseUrl, tz)
        if (digestResult.success) await markTaskRun(supabase, 'daily_analysis')
        // Fehlendes Quellmaterial ist KEIN Fehler, sondern ein Warten: der
        // Abruf kann sich verspaeten (s. 2026-08-23). Der Unterschied ist nicht
        // kosmetisch — beide Zustaende setzen keine Tagesmarke, aber nur einer
        // davon soll im Log nach Stoerung aussehen.
        results.dailyAnalysis = digestResult.success
          ? 'completed'
          : (digestResult.waitingForSources ? 'waiting_for_sources' : 'error')
        if (digestResult.digestId) results.digestId = digestResult.digestId
        if (digestResult.synthesesCreated !== undefined) results.synthesesCreated = digestResult.synthesesCreated.toString()
      } catch (error) {
        console.error('[Scheduler] Daily analysis error:', error)
        results.dailyAnalysis = 'error'
      }
    } else {
      results.dailyAnalysis = recentlyRan ? 'already_ran' : 'not_scheduled'
    }
  }

  // Post Generation (requires daily analysis)
  if (config.postGeneration.enabled) {
    const shouldRun = runAll || isTimeMatch(config.postGeneration.hour, config.postGeneration.minute, currentHour, currentMinute)
    const recentlyRan = !forceRun && await hasRunToday(supabase, 'post_generation', tz)
    const gate = dependencyGate(results.dailyAnalysis)
    if (shouldRun && !recentlyRan) {
      if (gate === 'waiting' && config.dailyAnalysis.enabled) {
        // WARTEN, nicht ueberspringen: es wird keine Tagesmarke gesetzt, also
        // nimmt der naechste Tick den Artikel auf, sobald die Analyse steht.
        // Der Tag ist damit nicht verloren, nur spaeter dran.
        console.log('[Scheduler] Post generation waits for daily analysis')
        results.postGeneration = 'waiting_for_analysis'
      } else {
        // Enqueue a resumable article job (processed over later ticks by the
        // advanceArticleJob block below). The job's finalize phase calls
        // markTaskRun('post_generation') when the post is actually written.
        console.log('[Scheduler] Enqueuing daily post job...')
        try {
          const { data: digest } = await supabase
            .from('daily_digests')
            .select('id')
            .order('digest_date', { ascending: false })
            .limit(1)
            .single()
          if (!digest) {
            results.postGeneration = 'no_digest'
          } else {
            const { createArticleJob } = await import('@/lib/article-jobs/service')
            const model = await getModelForUseCase('ghostwriter')
            const r = await createArticleJob({
              digestId: digest.id,
              maxItems: config.postGeneration.maxItems ?? MAX_DIGEST_SECTIONS,
              model,
              effort: config.postGeneration.effort ?? 'high',
              vocabularyIntensity: 50,
              repoIntensity: 40,
            })
            results.postGeneration = r.created ? 'job_enqueued' : `skipped_${r.reason}`
          }
        } catch (error) {
          console.error('[Scheduler] Post generation enqueue error:', error)
          results.postGeneration = 'error'
        }
      }
    } else {
      results.postGeneration = recentlyRan ? 'already_ran' : 'not_scheduled'
    }
  }

  // Article-Job Processing: advance the oldest open article job by ONE phase
  // (planning → writing(×n) → finalizing → done). Runs every tick so a job
  // enqueued at 05:30 completes over the following ticks, each well under 300s.
  // Placed early so the writing phase gets a generous time budget. Best-effort,
  // non-fatal for the rest of the cron.
  try {
    const { advanceArticleJob } = await import('@/lib/article-jobs/service')
    results.articleJob = await advanceArticleJob()
  } catch (error) {
    console.error('[Scheduler] Article job error:', error)
    results.articleJob = 'error'
  }

  // Rankings: pausiert bis Spend-Budget steht (Beobachtungsphase) — läuft autonom
  // NUR wenn RANKINGS_CRON_ENABLED=true. Bis dahin manueller Lauf via /admin/rankings.
  // advanceRankingJob ist Claim-/Lease-geschützt (FOR UPDATE SKIP LOCKED); Article-Job
  // hat Vorrang (Budget-Guard).
  if (process.env.RANKINGS_CRON_ENABLED === 'true') {
    try {
      const remainingMs = 300_000 - (Date.now() - schedulerStartedAt)
      if (currentHour >= 6) {
        const { createRankingJob } = await import('@/lib/rankings/jobs')
        results.rankingEnqueue = (await createRankingJob({ mode: 'daily' })).created ? 'enqueued' : 'skipped'
      }
      if (remainingMs > 150_000) {
        const { advanceRankingJob } = await import('@/lib/rankings/jobs')
        results.rankingJob = await advanceRankingJob()
      } else {
        results.rankingJob = 'skipped_budget'
      }
    } catch (error) {
      console.error('[Scheduler] Ranking job error:', error)
      results.rankingJob = 'error'
    }
  } else {
    results.rankingJob = 'cron_disabled'
  }

  // Newsletter Send
  if (config.newsletterSend?.enabled) {
    const shouldRunSend = runAll || isTimeMatch(config.newsletterSend.hour, config.newsletterSend.minute, currentHour, currentMinute)
    const sendRecentlyRan = !forceRun && await hasRunToday(supabase, 'newsletter_send', tz)

    if (shouldRunSend && !sendRecentlyRan) {
      console.log('[Scheduler] Triggering newsletter send...')
      try {
        // Get latest published post
        const { data: latestPost } = await supabase
          .from('generated_posts')
          .select('id')
          .eq('status', 'published')
          .order('created_at', { ascending: false })
          .limit(1)
          .single()

        if (latestPost) {
          const controller = new AbortController()
          const timeoutId = setTimeout(() => controller.abort(), 60000) // 60s timeout
          try {
            const sendRes = await fetch(`${baseUrl}/api/admin/newsletter-send`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${process.env.CRON_SECRET}`,
              },
              body: JSON.stringify({ postId: latestPost.id }),
              signal: controller.signal,
            })
            clearTimeout(timeoutId)
            if (!sendRes.ok) {
              throw new Error(`Newsletter send returned HTTP ${sendRes.status}`)
            }
          } catch (error) {
            clearTimeout(timeoutId)
            if (error instanceof Error && error.name === 'AbortError') {
              console.error('[Scheduler] Newsletter send timeout after 60s')
            }
            throw error
          }
          await markTaskRun(supabase, 'newsletter_send')
          results.newsletterSend = 'completed'
        } else {
          results.newsletterSend = 'no_post'
        }
      } catch (error) {
        console.error('[Scheduler] Newsletter send error:', error)
        results.newsletterSend = 'error'
      }
    } else if (sendRecentlyRan) {
      results.newsletterSend = 'already_ran'
    } else {
      results.newsletterSend = 'not_scheduled'
    }
  }

  // Queue Maintenance: Expire old items + reset stuck items (runs every time cron is called)
  try {
    const expiredCount = await expireOldQueueItems()
    if (expiredCount > 0) {
      console.log(`[Scheduler] Expired ${expiredCount} old queue items`)
    }

    // Reset items stuck in "selected" status for >24 hours (abandoned drafts)
    const resetCount = await resetStuckSelectedItems(24)

    // Sync any published posts that still have pending_queue_item_ids (one-time cleanup)
    const syncResult = await syncPublishedPostsQueueItems()

    const maintenanceActions: string[] = []
    if (expiredCount > 0) maintenanceActions.push(`expired:${expiredCount}`)
    if (resetCount > 0) maintenanceActions.push(`reset:${resetCount}`)
    if (syncResult.itemsMarked > 0) maintenanceActions.push(`synced:${syncResult.itemsMarked}`)

    results.queueMaintenance = maintenanceActions.length > 0 ? maintenanceActions.join(',') : 'ok'
  } catch (error) {
    console.error('[Scheduler] Queue maintenance error:', error)
    results.queueMaintenance = 'error'
  }

  // Translation Queue Processing: Process pending translations directly (no HTTP subrequest)
  try {
    const { processTranslationQueue } = await import('@/lib/i18n/translation-queue')
    const translationResult = await processTranslationQueue(supabase, { maxBatches: 3, batchSize: 1 })

    if (translationResult.totalProcessed > 0) {
      console.log(`[Scheduler] Processed ${translationResult.totalProcessed} translations (${translationResult.totalSuccess} success, ${translationResult.totalFailed} failed)`)
      results.translationQueue = `processed_${translationResult.totalProcessed}_success_${translationResult.totalSuccess}`
    } else {
      results.translationQueue = 'empty'
    }
  } catch (error) {
    console.error('[Scheduler] Translation queue error:', error)
    results.translationQueue = 'error'
  }

  // Apple episode links: Apple indexes new episodes with a delay, so the link is
  // often missing at publish time. Backfill recently published episodes here.
  try {
    const { backfillMissingAppleEpisodeUrls } = await import('@/lib/podcast/apple-lookup')
    const filled = await backfillMissingAppleEpisodeUrls()
    results.appleEpisodeLinks = filled > 0 ? `filled_${filled}` : 'none'
  } catch (error) {
    console.error('[Scheduler] Apple episode link backfill error:', error)
    results.appleEpisodeLinks = 'error'
  }

  // Analytics Retention (SEC-008): purges analytics_events (>180d) and
  // podcast_plays (>400d) via the cleanup_analytics_retention() RPC. No fixed
  // time slot — runs once per day on the first tick, gated by hasRunToday like
  // the other daily tasks above (not every tick, unlike the maintenance blocks
  // below this comment, since it's a DB-wide DELETE and doesn't need to run
  // more than once a day).
  try {
    const retentionRecentlyRan = !forceRun && await hasRunToday(supabase, 'analytics_retention', tz)
    if (!retentionRecentlyRan) {
      const { error: retentionError } = await supabase.rpc('cleanup_analytics_retention')
      if (retentionError) {
        console.error('[Scheduler] Analytics retention cleanup error:', retentionError)
        results.analyticsRetention = 'error'
      } else {
        await markTaskRun(supabase, 'analytics_retention')
        results.analyticsRetention = 'completed'
      }
    } else {
      results.analyticsRetention = 'already_ran'
    }
  } catch (error) {
    console.error('[Scheduler] Analytics retention cleanup error:', error)
    results.analyticsRetention = 'error'
  }

  // Subscriber token cleanup (SEC-001): every newsletter mints three tokens
  // per recipient, so the table grows by ~3x the list size per send. Expired
  // rows and rows consumed more than a week ago carry no value - the hash
  // cannot be reversed, but there is no reason to keep them either. Daily,
  // gated like the tasks above.
  try {
    const tokenCleanupRan = !forceRun && await hasRunToday(supabase, 'subscriber_token_cleanup', tz)
    if (!tokenCleanupRan) {
      const { error: tokenError } = await supabase.rpc('cleanup_expired_subscriber_action_tokens')
      if (tokenError) {
        console.error('[Scheduler] Subscriber token cleanup error:', tokenError)
        results.subscriberTokenCleanup = 'error'
      } else {
        await markTaskRun(supabase, 'subscriber_token_cleanup')
        results.subscriberTokenCleanup = 'completed'
      }
    } else {
      results.subscriberTokenCleanup = 'already_ran'
    }
  } catch (error) {
    console.error('[Scheduler] Subscriber token cleanup error:', error)
    results.subscriberTokenCleanup = 'error'
  }

  // Admin session cleanup (SEC-015): expired and long-revoked session rows.
  try {
    const sessionCleanupRan = !forceRun && await hasRunToday(supabase, 'admin_session_cleanup', tz)
    if (!sessionCleanupRan) {
      const { error: sessionError } = await supabase.rpc('cleanup_expired_admin_sessions')
      if (sessionError) {
        console.error('[Scheduler] Admin session cleanup error:', sessionError)
        results.adminSessionCleanup = 'error'
      } else {
        await markTaskRun(supabase, 'admin_session_cleanup')
        results.adminSessionCleanup = 'completed'
      }
    } else {
      results.adminSessionCleanup = 'already_ran'
    }
  } catch (error) {
    console.error('[Scheduler] Admin session cleanup error:', error)
    results.adminSessionCleanup = 'error'
  }

  // Cron heartbeat: unconditional record of every completed invocation so the
  // tick cadence is observable (Vercel retains runtime logs only briefly). The
  // gap between consecutive heartbeats = the real cron interval; the articleJob
  // field shows whether each tick reached + what it did to the open job.
  try {
    await supabase
      .from('settings')
      .upsert({
        key: 'cron_heartbeat',
        value: {
          timestamp: now.toISOString(),
          mez: `${currentHour}:${String(currentMinute).padStart(2, '0')}`,
          articleJob: results.articleJob ?? null,
          postGeneration: results.postGeneration ?? null,
          rankingJob: results.rankingJob ?? null,
          rankingEnqueue: results.rankingEnqueue ?? null,
        },
      }, { onConflict: 'key' })
  } catch (error) {
    console.error('[Scheduler] heartbeat write failed:', error)
  }

  return NextResponse.json({
    success: true,
    timestamp: now.toISOString(),
    currentTimeMEZ: `${currentHour}:${String(currentMinute).padStart(2, '0')}`,
    timezone: tz,
    currentTimeUTC: `${now.getUTCHours()}:${String(now.getUTCMinutes()).padStart(2, '0')}`,
    results,
  })
}

// Run daily analysis, save digest, and trigger synthesis
async function runDailyAnalysisAndSynthesis(supabase: ReturnType<typeof createAdminClient>, baseUrl: string, tz: string): Promise<{
  success: boolean
  digestId?: string
  synthesesCreated?: number
  error?: string
  /** Es fehlte nur an Quellmaterial — der Scheduler wartet dann, statt zu melden. */
  waitingForSources?: boolean
}> {
  // Digest-Datum = lokaler Tag der Zeitplan-Zone, Analyse-Fenster = UTC-Tag
  // (Begründung in lib/scheduler/clock.ts, dayKeys).
  const { digestDate, analysisDate } = dayKeys(new Date(), tz)

  console.log(`[DailyAnalysis] Starting analysis for digest ${digestDate} (Fenster bis ${analysisDate} UTC, Zone ${tz})`)

  // Check if we already have a digest for this date
  const { data: existingDigest } = await supabase
    .from('daily_digests')
    .select('id, created_at')
    .eq('digest_date', digestDate)
    .single()

  if (existingDigest) {
    console.log(`[DailyAnalysis] Digest already exists for ${digestDate}, skipping analysis`)
    // Check if synthesis already ran for this digest via news_queue (pipeline no
    // longer writes to developed_syntheses). Seit dem Digest-Zeitpunkt statt seit
    // UTC-Mitternacht: in Zonen östlich von UTC liegt das lokale Digest-Datum
    // vor seiner UTC-Mitternacht, und die Synthese liefe ein zweites Mal.
    const { count: queueCount } = await supabase
      .from('news_queue')
      .select('id', { count: 'exact', head: true })
      .gte('queued_at', existingDigest.created_at)

    if (!queueCount || queueCount === 0) {
      console.log(`[DailyAnalysis] Running synthesis for existing digest ${existingDigest.id}`)
      const synthResult = await runSynthesisPipelineWithProgress(
        existingDigest.id, {}, (event) => {
          if (event.type === 'partial' || event.type === 'error') {
            console.log(`[DailyAnalysis] Synthesis progress: ${event.message || event.error}`)
          }
        }
      )
      return {
        success: true,
        digestId: existingDigest.id,
        synthesesCreated: synthResult.synthesesDeveloped,
      }
    }
    console.log(`[DailyAnalysis] Synthesis already ran today (${queueCount} items in queue)`)
    return { success: true, digestId: existingDigest.id }
  }

  // Step 1: Run analysis in-process (no HTTP subrequest).
  // Previous HTTP fetch hit Vercel's deployment→production redirect which strips
  // the Authorization header, causing silent 401s and missing digests.
  console.log('[DailyAnalysis] Running analysis in-process...')
  const analysisResult = await processAnalysis(analysisDate)

  if (!analysisResult.success || !analysisResult.content) {
    // Fehlendes Material getrennt melden: der Abruf kann sich verspaeten, und
    // dann soll die Kette warten statt den Tag als gestoert abzuhaken.
    if (analysisResult.noSources) {
      console.log('[DailyAnalysis] Noch kein Quellmaterial — warte auf den naechsten Abruf')
    } else {
      console.error('[DailyAnalysis] Analysis failed:', analysisResult.error)
    }
    return { success: false, error: analysisResult.error || 'Analysis failed', waitingForSources: analysisResult.noSources }
  }

  const analysisContent = analysisResult.content
  const analyzedItemIds = analysisResult.itemIds ?? []

  if (analysisContent.length < MIN_ANALYSIS_LENGTH) {
    console.error('[DailyAnalysis] Analysis content too short')
    return { success: false, error: 'Analysis content too short' }
  }

  console.log(`[DailyAnalysis] Collected ${analysisContent.length} chars, ${analyzedItemIds.length} source items`)

  // Step 2: Save digest to database
  const { data: newDigest, error: insertError } = await supabase
    .from('daily_digests')
    .insert({
      digest_date: digestDate,
      analysis_content: analysisContent,
      word_count: analysisContent.split(/\s+/).length,
      sources_used: analyzedItemIds.length > 0 ? analyzedItemIds : null,
    })
    .select('id')
    .single()

  if (digestInsertOutcome(insertError) === 'parallel_run') {
    // Unique-Index (seit 2026-11-07): ein paralleler Lauf war schneller und
    // fuehrt die Synthese selbst aus — hier nichts doppelt anstossen.
    console.log(`[DailyAnalysis] Digest fuer ${digestDate} hat ein paralleler Lauf schon gespeichert — uebernommen`)
    return { success: true }
  }

  if (insertError || !newDigest) {
    console.error('[DailyAnalysis] Failed to save digest:', insertError)
    return { success: false, error: `Failed to save digest: ${insertError?.message}` }
  }

  console.log(`[DailyAnalysis] Saved digest ${newDigest.id}`)

  // Step 3: Run synthesis pipeline (with timeout protection)
  console.log('[DailyAnalysis] Starting synthesis pipeline...')
  try {
    const synthResult = await runSynthesisPipelineWithProgress(
      newDigest.id, {}, (event) => {
        if (event.type === 'partial' || event.type === 'error') {
          console.log(`[DailyAnalysis] Synthesis progress: ${event.message || event.error}`)
        }
      }
    )
    console.log(`[DailyAnalysis] Synthesis complete: ${synthResult.synthesesDeveloped} syntheses created`)

    // Step 4: Generate today's assisted-ranking suggestions on the freshly
    // queued articles, so the panel shows fresh suggestions each morning
    // without a manual click. Graceful — a failure must not fail the pipeline.
    let rankingSuggested = 0
    try {
      const { generateRankingSuggestions } = await import('@/lib/news-queue/ranking-service')
      const ranking = await generateRankingSuggestions()
      rankingSuggested = ranking.suggestions.length
      console.log(`[DailyAnalysis] Generated ${rankingSuggested} ranking suggestions`)
    } catch (rankErr) {
      console.error('[DailyAnalysis] Ranking generation failed (non-fatal):', rankErr)
    }

    void rankingSuggested
    return {
      success: true,
      digestId: newDigest.id,
      synthesesCreated: synthResult.synthesesDeveloped,
    }
  } catch (synthError) {
    console.error('[DailyAnalysis] Synthesis failed:', synthError)
    // Still return success for digest creation
    return {
      success: true,
      digestId: newDigest.id,
      synthesesCreated: 0,
      error: `Synthesis failed: ${synthError instanceof Error ? synthError.message : 'Unknown'}`,
    }
  }
}
