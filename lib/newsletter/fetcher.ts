import { GmailClient } from '@/lib/gmail/client'
import { getRequiredGmailAccount, isAllowedGmailAccount, loadAllowedGmailRefreshToken } from '@/lib/gmail/oauth'
import { parseNewsletterHtml } from '@/lib/email/parser'
import { extractArticleContent, isArticleTooOld, isLikelyArticleUrl, isNonArticleLinkText, extractViaMarkdownNew, decodeTrackingUrl } from '@/lib/scraper/article-extractor'
import { createAdminClient } from '@/lib/supabase/admin'
import { backfillMissingEmbeddings } from '@/lib/embeddings/backfill'
import { getAllowedIngestionSenders, isAllowedIngestionSender, extractEmailAddress } from '@/lib/security/ingestion-allowlist'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'

/**
 * Builds a normalized deduplication key (`sender::subject`) so direct + forwarded
 * deliveries of the same newsletter (different gmail_message_ids) are deduplicated
 * before link extraction and daily_repo insert.
 */
export function buildNewsletterDedupKey(
  from: string | null | undefined,
  subject: string | null | undefined,
): string | null {
  const sender = extractEmailAddress(from) || (from || '').trim().toLowerCase()
  if (!sender) return null
  let normSubj = (subject || '').trim()
  let prev = ''
  while (normSubj !== prev) {
    prev = normSubj
    normSubj = normSubj.replace(/^(?:re|fwd?|wg)\s*:\s*/i, '').trim()
  }
  normSubj = normSubj.replace(/\s+/g, ' ').toLowerCase()
  if (!normSubj) return null
  return `${sender}::${normSubj}`
}

// Default fetch window - can be overridden per request
const DEFAULT_FETCH_WINDOW_HOURS = 28

// Article processing constants
const BATCH_SIZE = 10 // Process 10 articles in parallel per batch
const MAX_LINKS_PER_NEWSLETTER = 25 // Cap extracted links per newsletter (#7)
const MAX_TOTAL_ARTICLES_PER_RUN = 60 // Cap total articles extracted in one run (#7)

/**
 * Extract specific Substack newsletter URL from email address
 * e.g., "Machine Learning Pills <mlpills@substack.com>" → "https://mlpills.substack.com"
 */
function getSubstackNewsletterUrl(email: string | null): string | null {
  if (!email || !email.includes('@substack.com')) return null
  const match = email.match(/([a-z0-9_+-]+)@substack\.com/i)
  if (!match) return null
  // Remove + variants (e.g., "getfivethings+tech" → "getfivethings")
  const subdomain = match[1].split('+')[0]
  return `https://${subdomain}.substack.com`
}

/**
 * Detect if a newsletter contains full article content vs. being a digest with teasers.
 * Full-content newsletters don't need article extraction - the newsletter IS the article.
 *
 * CONSERVATIVE approach: Only skip article extraction when we're VERY sure it's full content.
 * It's better to try crawling and fail than to miss articles.
 *
 * @param plainText - The newsletter's plain text content
 * @param totalArticleLinks - Number of links categorized as 'article' type (BEFORE URL filtering)
 * @param senderEmail - The sender's email address
 */
function isFullContentNewsletter(
  plainText: string,
  totalArticleLinks: number,
  senderEmail: string | null
): boolean {
  const contentLength = plainText?.length || 0

  // Known DIGEST newsletter patterns - NEVER skip these, always try to extract articles
  const knownDigestPatterns = [
    /getfivethings/i,           // Five Things Tech
    /morningbrew/i,             // Morning Brew
    /techmeme/i,                // Techmeme
    /theinformation/i,          // The Information
    /strictlyvc/i,              // StrictlyVC
    /businessinsider/i,         // Business Insider
    /washingtonpost/i,          // Washington Post
    /nytimes/i,                 // New York Times
    /wsj\.com/i,                // Wall Street Journal
    /newyorker/i,               // New Yorker
    /theatlantic/i,             // The Atlantic
    /beehiiv/i,                 // Beehiiv newsletters (often digests)
    /handelsblatt/i,            // Handelsblatt
    /superhuman/i,              // Superhuman AI newsletter
  ]

  const isKnownDigest = knownDigestPatterns.some(p => p.test(senderEmail || ''))
  if (isKnownDigest) {
    return false  // Always try to extract articles from known digests
  }

  // If there are many article-type links (3+), it's likely a digest
  if (totalArticleLinks >= 3) {
    return false
  }

  // Very short content is never "full content"
  if (contentLength < 2000) return false

  // Only consider "full content" if:
  // 1. Very substantial content (10000+ chars) AND
  // 2. Very few article links (0-1)
  // This is a VERY conservative threshold
  if (contentLength > 10000 && totalArticleLinks <= 1) {
    console.log(`[Newsletter Fetch] Detected as FULL CONTENT newsletter (${contentLength} chars, ${totalArticleLinks} article links)`)
    return true
  }

  // Personal Substack with substantial content and NO article links = likely full content
  const isSubstack = senderEmail?.includes('@substack.com')
  if (isSubstack && contentLength > 5000 && totalArticleLinks === 0) {
    console.log(`[Newsletter Fetch] Detected as FULL CONTENT Substack (${contentLength} chars, 0 article links)`)
    return true
  }

  return false
}

// Configuration for +dailyrepo email imports
const EMAIL_NOTE_CONFIG = {
  senderEmail: null, // No sender filter - any email with +dailyrepo in subject
  subjectTag: '+dailyrepo',
  hoursBack: 24,
}

/**
 * Extract plain text from email body for email notes
 */
function extractPlainTextFromEmail(htmlBody: string | null, textBody: string | null): string {
  if (textBody) return textBody.trim()
  if (!htmlBody) return ''

  return htmlBody
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?(p|div|br|h[1-6]|li|tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n\s*\n/g, '\n\n')
    .trim()
}

/**
 * Clean up the subject line by removing the +dailyrepo tag
 */
function cleanDailyRepoSubject(subject: string): string {
  return subject
    .replace(/\+dailyrepo/gi, '')
    .replace(/^\s*[-:]\s*/, '')
    .trim() || 'E-Mail Notiz'
}

interface UnfetchedEmail {
  email: string
  name: string
  count: number
  subjects: string[]
  latestDate: string
}

export interface ArticleToExtract {
  url: string
  title: string
  newsletterTitle: string
  newsletterEmail: string
  snippetText?: string  // Context text from newsletter HTML, used as last-resort content
}

export interface FetchProgress {
  type: 'start' | 'newsletter' | 'article' | 'article_urls' | 'email_note' | 'unfetched_emails' | 'embedding_backfill' | 'complete' | 'error'
  phase: 'fetching' | 'processing' | 'extracting' | 'importing_notes' | 'scanning_unfetched' | 'embedding_backfill' | 'done'
  current?: number
  total?: number
  batch?: {
    current: number
    total: number
  }
  item?: {
    title: string
    from?: string
    url?: string
    status: 'pending' | 'processing' | 'success' | 'error' | 'skipped'
    error?: string
  }
  summary?: {
    newsletters: number
    articles: number
    emailNotes: number
    errors: number
    totalCharacters: number
  }
  unfetchedEmails?: UnfetchedEmail[]
  articleUrls?: ArticleToExtract[]
}

export interface NewsletterFetchResult {
  success: boolean
  newsletters: number
  articles: number
  emailNotes: number
  errors: number
  totalCharacters: number
}

export async function runNewsletterFetch(options?: {
  targetDate?: string
  force?: boolean
  hoursBack?: number
  scanOnly?: boolean
  onProgress?: (event: FetchProgress) => void
}): Promise<NewsletterFetchResult> {
  const send = (event: FetchProgress) => options?.onProgress?.(event)

  try {
    console.log('[Newsletter Fetch] Starting...', options?.targetDate ? `for date ${options.targetDate}` : 'since last crawl')
    const supabase = createAdminClient()

    // Get Gmail tokens (pinned to allowed account)
    console.log('[Newsletter Fetch] Getting Gmail tokens...')
    const expectedAccount = getRequiredGmailAccount()
    const tokenResult = await loadAllowedGmailRefreshToken(supabase)

    if (!tokenResult.ok) {
      const msg =
        tokenResult.reason === 'wrong_account'
          ? `Falsches Gmail-Konto verbunden (${tokenResult.foundEmail || 'unbekannt'}) — erwartet wird ${expectedAccount}`
          : 'Gmail nicht verbunden'
      if (tokenResult.reason === 'wrong_account') {
        console.error(`[Newsletter Fetch] ${msg}`)
      }
      send({ type: 'error', phase: 'fetching', item: { title: msg, status: 'error' } })
      return { success: false, newsletters: 0, articles: 0, emailNotes: 0, errors: 1, totalCharacters: 0 }
    }

    // Get enabled newsletter sources
    const { data: sources } = await supabase
      .from('newsletter_sources')
      .select('email, name')
      .eq('enabled', true)

    if (!sources || sources.length === 0) {
      send({ type: 'complete', phase: 'done', summary: { newsletters: 0, articles: 0, emailNotes: 0, errors: 0, totalCharacters: 0 } })
      return { success: true, newsletters: 0, articles: 0, emailNotes: 0, errors: 0, totalCharacters: 0 }
    }

    send({ type: 'start', phase: 'fetching', total: sources.length })

    // Fetch emails - use targetDate if provided, otherwise since last crawl
    const gmailClient = new GmailClient(tokenResult.refreshToken)

    // Zugang vorab pruefen: Die Abrufe unten fangen Fehler pro Batch ab und
    // liefern dann 0 Mails — bei ungueltigem Token (invalid_grant) sah das am
    // 2026-11-07 aus wie „Post noch nicht da", und die Tagesanalyse lief mit
    // altem Material los. Nur die Meldung loggen: das Fehlerobjekt von gaxios
    // enthaelt den Refresh-Token im Klartext.
    try {
      const profile = await gmailClient.getProfile()
      if (!isAllowedGmailAccount(profile.email)) {
        const msg = `Falsches Gmail-Konto verbunden (${profile.email}) — erwartet wird ${expectedAccount}`
        console.error(`[Newsletter Fetch] ${msg}`)
        send({ type: 'error', phase: 'fetching', item: { title: msg, status: 'error' } })
        return { success: false, newsletters: 0, articles: 0, emailNotes: 0, errors: 1, totalCharacters: 0 }
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      console.error(`[Newsletter Fetch] Gmail-Zugriff fehlgeschlagen: ${reason}`)
      send({ type: 'error', phase: 'fetching', item: { title: `Gmail-Zugriff fehlgeschlagen: ${reason}`, status: 'error' } })
      return { success: false, newsletters: 0, articles: 0, emailNotes: 0, errors: 1, totalCharacters: 0 }
    }

    let afterDate: Date
    let beforeDate: Date | undefined

    // BULLETPROOF APPROACH: Fetch configurable time window, deduplicate by Gmail message ID
    // targetDate only controls which newsletter_date the items get assigned to
    // No complex timestamp tracking needed - we simply skip emails already imported
    const fetchWindowHours = options?.hoursBack ?? DEFAULT_FETCH_WINDOW_HOURS
    afterDate = new Date(Date.now() - fetchWindowHours * 60 * 60 * 1000)
    console.log(`[Newsletter Fetch] Fetching last ${fetchWindowHours}h: since ${afterDate.toISOString()}`)
    if (options?.targetDate) {
      console.log(`[Newsletter Fetch] Items will be assigned to newsletter_date: ${options.targetDate}`)
    }

    const senderEmails = sources.map(s => s.email)

    // All items from this fetch get the same newsletter_date:
    // - Normal fetch: today's date (all new emails since last fetch go into today's digest)
    // - Historical import: the specified targetDate
    const todayDate = new Date().toISOString().split('T')[0]
    const fetchDate = options?.targetDate || todayDate

    send({ type: 'newsletter', phase: 'fetching', item: { title: 'Emails werden abgerufen...', status: 'processing' } })

    // Dynamic maxResults: at least 3 emails per source, minimum 300
    // INCREASED (2026-01-18): Higher limits to avoid missing low-volume senders
    const maxResults = Math.max(300, senderEmails.length * 3)
    console.log('[Newsletter Fetch] Fetching emails from', senderEmails.length, 'sources (maxResults:', maxResults, '):', senderEmails.slice(0, 5), senderEmails.length > 5 ? '...' : '')

    // Fetch emails from registered sources
    const senderEmails_fetched = await gmailClient.fetchEmailsFromSenders(senderEmails, maxResults, afterDate, beforeDate)
    console.log('[Newsletter Fetch] Fetched', senderEmails_fetched.length, 'emails from sources')

    // Also fetch emails from newsstand labels (catches newsletters not yet registered as sources)
    // SIMPLIFIED: The improved fetchEmailsFromLabels now handles # prefix automatically
    const NEWSSTAND_LABELS = ['newsstand-ai', 'newsstand-marketing']
    send({ type: 'newsletter', phase: 'fetching', item: { title: 'Emails aus Labels werden abgerufen...', status: 'processing' } })

    let labelEmails: typeof senderEmails_fetched = []
    for (const labelPattern of NEWSSTAND_LABELS) {
      try {
        // INCREASED: Fetch up to 150 emails per label to ensure good coverage
        const emails = await gmailClient.fetchEmailsFromLabels(labelPattern, 150, afterDate)
        if (emails.length > 0) {
          console.log(`[Newsletter Fetch] Fetched ${emails.length} emails from label "${labelPattern}"`)
          labelEmails = labelEmails.concat(emails)
        }
      } catch (err) {
        console.log(`[Newsletter Fetch] No emails from label "${labelPattern}" (may not exist):`, err)
      }
    }
    console.log('[Newsletter Fetch] Total emails from labels:', labelEmails.length)

    // Merge and deduplicate by email ID
    const seenIds = new Set<string>()
    let allEmails: typeof senderEmails_fetched = []

    for (const email of [...senderEmails_fetched, ...labelEmails]) {
      if (!seenIds.has(email.id)) {
        seenIds.add(email.id)
        allEmails.push(email)
      }
    }
    console.log('[Newsletter Fetch] Total unique emails after merge:', allEmails.length)

    // ========================================
    // FALLBACK: Detect and fetch missed senders
    // ========================================
    // Identify registered senders that have NO emails in the batch
    // This catches newsletters that were missed due to batching limits or Gmail categorization
    const fetchedSenderEmails = new Set(
      allEmails.map(e => {
        // Extract email from "Name <email>" format
        const match = e.from.match(/<([^>]+)>/)
        return (match ? match[1] : e.from).toLowerCase()
      })
    )

    const missedSenders = senderEmails.filter(s => !fetchedSenderEmails.has(s.toLowerCase()))

    if (missedSenders.length > 0 && missedSenders.length <= 20) {
      // Only do fallback for up to 20 missed senders to avoid timeouts
      console.log(`[Newsletter Fetch] FALLBACK: ${missedSenders.length} registered senders had no emails in batch`)
      console.log('[Newsletter Fetch] Missed senders:', missedSenders.slice(0, 10), missedSenders.length > 10 ? '...' : '')

      send({ type: 'newsletter', phase: 'fetching', item: { title: `Fallback: ${missedSenders.length} verpasste Sender werden abgerufen...`, status: 'processing' } })

      let fallbackCount = 0
      for (const senderEmail of missedSenders) {
        try {
          const fallbackEmails = await gmailClient.fetchEmailsFromSingleSender(senderEmail, 3, afterDate)
          if (fallbackEmails.length > 0) {
            console.log(`[Newsletter Fetch] FALLBACK SUCCESS: Found ${fallbackEmails.length} emails from ${senderEmail}`)
            for (const email of fallbackEmails) {
              if (!seenIds.has(email.id)) {
                seenIds.add(email.id)
                allEmails.push(email)
                fallbackCount++
              }
            }
          }
        } catch (err) {
          console.log(`[Newsletter Fetch] FALLBACK failed for ${senderEmail}:`, err)
        }
      }

      if (fallbackCount > 0) {
        console.log(`[Newsletter Fetch] FALLBACK: Added ${fallbackCount} additional emails from missed senders`)
        send({ type: 'newsletter', phase: 'fetching', item: { title: `Fallback: ${fallbackCount} zusätzliche Emails gefunden`, status: 'success' } })
      }
    } else if (missedSenders.length > 20) {
      console.log(`[Newsletter Fetch] WARNING: ${missedSenders.length} missed senders (too many for fallback)`)
      console.log('[Newsletter Fetch] Sample missed senders:', missedSenders.slice(0, 10))
    }

    // Filter emails that are older than afterDate (Gmail's after: query only uses date, not time)
    // This ensures we only process emails received AFTER the timestamp, not just on the same day
    const emails = options?.targetDate
      ? allEmails // For historical imports, keep all emails of that day
      : allEmails.filter(email => email.date >= afterDate)

    if (emails.length < allEmails.length) {
      console.log(`[Newsletter Fetch] Filtered ${allEmails.length - emails.length} emails older than ${afterDate.toISOString()}`)
    }

    // Log unique senders found (after fallback)
    const uniqueSenders = new Set(emails.map(e => e.from))
    console.log('[Newsletter Fetch] Unique senders in fetch:', uniqueSenders.size, Array.from(uniqueSenders).slice(0, 5))

    send({ type: 'newsletter', phase: 'processing', current: 0, total: emails.length, item: { title: `${emails.length} Emails gefunden (${uniqueSenders.size} Quellen)`, status: 'success' } })

    let processedNewsletters = 0
    let processedArticles = 0
    let skippedNewsletters = 0
    let errors = 0
    let totalCharacters = 0
    const articleUrls: ArticleToExtract[] = []

    // BULLETPROOF DEDUP: Fetch all existing gmail_message_ids in ONE query
    // Gmail message IDs are globally unique - no need to check by date or composite keys
    // We extract the IDs we're about to process and query only those (efficient batch lookup)
    const incomingGmailIds = emails.map(e => e.id)
    console.log(`[Newsletter Fetch] Checking ${incomingGmailIds.length} gmail_message_ids for dedup`)

    const { data: existingEntries } = await supabase
      .from('daily_repo')
      .select('id, gmail_message_id')
      .in('gmail_message_id', incomingGmailIds)

    // Build in-memory lookup Set with gmail_message_id
    const existingGmailIds = new Set<string>()
    const existingIdByGmailId = new Map<string, string>()  // gmail_message_id -> db id (for force delete)
    for (const entry of existingEntries || []) {
      if (entry.gmail_message_id) {
        existingGmailIds.add(entry.gmail_message_id)
        existingIdByGmailId.set(entry.gmail_message_id, entry.id)
      }
    }
    console.log(`[Newsletter Fetch] Found ${existingGmailIds.size} existing entries for dedup (by gmail_message_id)`)

    // Cross-delivery dedup (direct subscription + auto-forwarded copy share sender+subject
    // while carrying distinct gmail_message_ids): check recent 72h newsletters in daily_repo.
    const dedupSinceDate = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString().split('T')[0]
    const { data: recentNewsletters } = await supabase
      .from('daily_repo')
      .select('source_email, title')
      .eq('source_type', 'newsletter')
      .gte('newsletter_date', dedupSinceDate)

    const existingContentKeys = new Set<string>()
    for (const row of recentNewsletters || []) {
      const k = buildNewsletterDedupKey(row.source_email, row.title)
      if (k) existingContentKeys.add(k)
    }
    const seenContentKeysInRun = new Set<string>()

    // Process newsletters
    for (let i = 0; i < emails.length; i++) {
      const email = emails[i]

      send({
        type: 'newsletter',
        phase: 'processing',
        current: i + 1,
        total: emails.length,
        item: { title: email.subject, from: email.from, status: 'processing' }
      })

      try {
        // All emails since last fetch get newsletter_date = today (or targetDate for historical imports)
        const newsletterDate = fetchDate

        // BULLETPROOF DEDUP: Check by gmail_message_id
        const existingDbId = existingIdByGmailId.get(email.id)

        if (existingDbId) {
          if (options?.force) {
            // Delete existing entry to allow re-processing
            await supabase.from('daily_repo').delete().eq('id', existingDbId)
          } else {
            skippedNewsletters++
            console.log(`[Newsletter Fetch] Skipping duplicate (gmail_id: ${email.id}): "${email.subject}"`)
            send({
              type: 'newsletter',
              phase: 'processing',
              current: i + 1,
              total: emails.length,
              item: { title: email.subject, from: email.from, status: 'skipped' }
            })
            continue
          }
        }

        // Cross-delivery dedup: skip direct + forwarded duplicate (or duplicate copy in same batch)
        const contentKey = buildNewsletterDedupKey(email.from, email.subject)
        const isContentDup =
          Boolean(contentKey) &&
          (seenContentKeysInRun.has(contentKey!) || (!options?.force && existingContentKeys.has(contentKey!)))
        if (isContentDup) {
          skippedNewsletters++
          console.log(`[Newsletter Fetch] Skipping cross-delivery duplicate (${contentKey}): "${email.subject}"`)
          send({
            type: 'newsletter',
            phase: 'processing',
            current: i + 1,
            total: emails.length,
            item: { title: email.subject, from: email.from, status: 'skipped' }
          })
          continue
        }
        if (contentKey) {
          seenContentKeysInRun.add(contentKey)
          existingContentKeys.add(contentKey)
        }

        const htmlContent = email.htmlBody || email.textBody || ''
        const parsed = parseNewsletterHtml(htmlContent, email.subject, email.from, email.date)

        // Log all extracted links for debugging
        console.log(`[Newsletter Fetch] "${email.subject}" - Found ${parsed.links.length} total links`)
        const articleTypeLinks = parsed.links.filter(l => l.type === 'article')
        console.log(`[Newsletter Fetch] "${email.subject}" - ${articleTypeLinks.length} links with type='article'`)

        // Debug: log first 3 article links for visibility
        if (articleTypeLinks.length > 0) {
          console.log(`[Newsletter Fetch] Sample article links:`, articleTypeLinks.slice(0, 3).map(l => ({ url: l.url.slice(0, 80), text: l.text.slice(0, 30) })))
        }

        // Extract article links - filter out non-article URLs and subscribe links
        const links = parsed.links.filter(link => {
          if (link.type !== 'article') return false
          if (!isLikelyArticleUrl(link.url)) {
            console.log(`[Newsletter Fetch] Filtered out by isLikelyArticleUrl: ${link.url.slice(0, 80)}`)
            return false
          }
          if (isNonArticleLinkText(link.text)) {
            console.log(`[Newsletter Fetch] Filtered out by isNonArticleLinkText: "${link.text.slice(0, 50)}"`)
            return false
          }
          return true
        })
        console.log(`[Newsletter Fetch] "${email.subject}" - ${links.length} links after all filters`)

        // Check if this is a full-content newsletter (already contains the full article)
        // vs. a digest/curated newsletter (teasers with links to external articles)
        // Use articleTypeLinks.length (BEFORE filtering) to detect digests correctly
        const hasFullContent = isFullContentNewsletter(parsed.plainText, articleTypeLinks.length, email.from)

        // Only extract article links if this is NOT a full-content newsletter
        // Full-content newsletters don't need external article extraction
        if (!hasFullContent) {
          const cappedLinks = links.slice(0, MAX_LINKS_PER_NEWSLETTER)
          if (links.length > MAX_LINKS_PER_NEWSLETTER) {
            console.log(`[Newsletter Fetch] Capped links for "${email.subject}" from ${links.length} to ${MAX_LINKS_PER_NEWSLETTER}`)
          }
          for (const link of cappedLinks) {
            articleUrls.push({
              url: link.url,
              title: link.text || 'Unbekannter Artikel',
              newsletterTitle: email.subject,
              newsletterEmail: email.from,  // Track source newsletter for article
              snippetText: link.contextText,
            })
          }
        } else {
          console.log(`[Newsletter Fetch] Skipping article extraction - newsletter "${email.subject}" has full content`)
        }

        // Store newsletter - use targetDate if provided, otherwise use email date
        // For Substack newsletters: use specific newsletter URL (for proper favicon)
        // For others: use first article URL as source_url
        // newsletterDate is already defined above for deduplication
        const substackUrl = getSubstackNewsletterUrl(email.from)
        const primaryArticleUrl = links.length > 0 ? links[0].url : null
        // Prefer Substack-specific URL for proper favicon display, sanitized before persistence
        const sourceUrl = sanitizeUrl(substackUrl || primaryArticleUrl)
        const { error: insertError } = await supabase
          .from('daily_repo')
          .insert({
            source_type: 'newsletter',
            source_email: email.from,
            source_url: sourceUrl,
            title: email.subject,
            content: parsed.plainText,
            raw_html: htmlContent,
            newsletter_date: newsletterDate,
            email_received_at: email.date.toISOString(),
            gmail_message_id: email.id,  // BULLETPROOF: Store Gmail ID for deduplication
          })

        if (insertError) {
          throw new Error(insertError.message)
        }

        processedNewsletters++
        totalCharacters += parsed.plainText?.length || 0
        send({
          type: 'newsletter',
          phase: 'processing',
          current: i + 1,
          total: emails.length,
          item: { title: email.subject, from: email.from, status: 'success' }
        })
      } catch (err) {
        errors++
        send({
          type: 'newsletter',
          phase: 'processing',
          current: i + 1,
          total: emails.length,
          item: {
            title: email.subject,
            from: email.from,
            status: 'error',
            error: err instanceof Error ? err.message : 'Unbekannter Fehler'
          }
        })
      }
    }

    // ========================================
    // PHASE 2: Import +dailyrepo email notes
    // ========================================
    let processedEmailNotes = 0

    send({
      type: 'email_note',
      phase: 'importing_notes',
      item: { title: 'Suche +dailyrepo E-Mails...', status: 'processing' }
    })

    try {
      const allowedSenders = getAllowedIngestionSenders()
      const rawEmailNotes = allowedSenders && allowedSenders.size > 0
        ? await gmailClient.fetchEmailsBySubject(
            Array.from(allowedSenders),
            EMAIL_NOTE_CONFIG.subjectTag,
            50,
            EMAIL_NOTE_CONFIG.hoursBack
          )
        : []
      if (!allowedSenders || allowedSenders.size === 0) {
        console.warn('[Newsletter Fetch] No allowed ingestion senders configured for +dailyrepo; failing closed')
      }

      const emailNotes = rawEmailNotes.filter((note) => {
        if (isAllowedIngestionSender(note.from)) return true
        console.warn(`[Newsletter Fetch] Skipping +dailyrepo email from non-allowlisted sender: ${note.from}`)
        return false
      })

      console.log('[Newsletter Fetch] Found', emailNotes.length, '+dailyrepo emails')

      if (emailNotes.length > 0) {
        send({
          type: 'email_note',
          phase: 'importing_notes',
          current: 0,
          total: emailNotes.length,
          item: { title: `${emailNotes.length} +dailyrepo E-Mails gefunden`, status: 'success' }
        })

        for (let i = 0; i < emailNotes.length; i++) {
          const note = emailNotes[i]
          const cleanedTitle = cleanDailyRepoSubject(note.subject)

          send({
            type: 'email_note',
            phase: 'importing_notes',
            current: i + 1,
            total: emailNotes.length,
            item: { title: cleanedTitle, from: note.from, status: 'processing' }
          })

          try {
            // BULLETPROOF: Check by gmail_message_id
            const { data: existing } = await supabase
              .from('daily_repo')
              .select('id')
              .eq('gmail_message_id', note.id)
              .single()

            if (existing) {
              if (options?.force) {
                await supabase.from('daily_repo').delete().eq('id', existing.id)
              } else {
                send({
                  type: 'email_note',
                  phase: 'importing_notes',
                  current: i + 1,
                  total: emailNotes.length,
                  item: { title: cleanedTitle, from: note.from, status: 'skipped' }
                })
                continue
              }
            }

            const content = extractPlainTextFromEmail(note.htmlBody, note.textBody)

            if (!content || content.length < 10) {
              errors++
              send({
                type: 'email_note',
                phase: 'importing_notes',
                current: i + 1,
                total: emailNotes.length,
                item: { title: cleanedTitle, from: note.from, status: 'error', error: 'Kein Inhalt' }
              })
              continue
            }

            const noteDate = fetchDate
            const { error: insertError } = await supabase
              .from('daily_repo')
              .insert({
                source_type: 'email_note',
                source_email: note.from,
                source_url: null,
                title: cleanedTitle,
                content: content,
                newsletter_date: noteDate,
                email_received_at: note.date.toISOString(),
                gmail_message_id: note.id,  // BULLETPROOF: Store Gmail ID for deduplication
              })

            if (insertError) {
              throw new Error(insertError.message)
            }

            processedEmailNotes++
            totalCharacters += content.length
            send({
              type: 'email_note',
              phase: 'importing_notes',
              current: i + 1,
              total: emailNotes.length,
              item: { title: cleanedTitle, from: note.from, status: 'success' }
            })

          } catch (err) {
            errors++
            send({
              type: 'email_note',
              phase: 'importing_notes',
              current: i + 1,
              total: emailNotes.length,
              item: {
                title: cleanedTitle,
                from: note.from,
                status: 'error',
                error: err instanceof Error ? err.message : 'Unbekannter Fehler'
              }
            })
          }
        }
      } else {
        send({
          type: 'email_note',
          phase: 'importing_notes',
          item: { title: 'Keine +dailyrepo E-Mails gefunden', status: 'skipped' }
        })
      }
    } catch (err) {
      console.error('[Newsletter Fetch] Error fetching +dailyrepo emails:', err)
      send({
        type: 'email_note',
        phase: 'importing_notes',
        item: {
          title: '+dailyrepo Import fehlgeschlagen',
          status: 'error',
          error: err instanceof Error ? err.message : 'Unbekannter Fehler'
        }
      })
    }

    // ========================================
    // PHASE 3: Extract articles from newsletters (batched processing)
    // ========================================

    // Process all article links in batches of BATCH_SIZE
    // Deduplicate by URL first
    const seenArticleUrls = new Set<string>()
    const articlesToProcess = articleUrls
      .filter(a => {
        if (seenArticleUrls.has(a.url)) return false
        seenArticleUrls.add(a.url)
        return true
      })

    if (articleUrls.length !== articlesToProcess.length) {
      console.log(`[Newsletter Fetch] Articles dedup: ${articleUrls.length} → ${articlesToProcess.length} (${articleUrls.length - seenArticleUrls.size} dupes removed)`)
    }

    if (articlesToProcess.length > 0) {
      if (options?.scanOnly) {
        // In scan mode: just return the article URLs for the frontend to process in batches
        send({
          type: 'article_urls',
          phase: 'extracting',
          articleUrls: articlesToProcess,
          item: { title: `${articlesToProcess.length} Artikel-URLs gesammelt`, status: 'success' }
        })
      } else {
        // Legacy: process capped articles in one go (used by cron jobs etc.)
        const boundedArticles = articlesToProcess.slice(0, MAX_TOTAL_ARTICLES_PER_RUN)
        if (articlesToProcess.length > MAX_TOTAL_ARTICLES_PER_RUN) {
          console.log(`[Newsletter Fetch] Capped run article extraction from ${articlesToProcess.length} to ${MAX_TOTAL_ARTICLES_PER_RUN}`)
        }
        const result = await runArticleExtraction({
          articles: boundedArticles,
          fetchDate,
          force: options?.force,
          onProgress: send,
        })
        processedArticles = result.articles
        totalCharacters += result.totalCharacters
        errors += result.errors
      }
    }

    // BULLETPROOF: No timestamp update needed!
    // We always fetch last 48h and deduplicate by gmail_message_id

    // ========================================
    // PHASE 4: Scan all mail for potential newsletter sources
    // ========================================
    let unfetchedEmails: UnfetchedEmail[] = []

    try {
      send({
        type: 'newsletter',
        phase: 'scanning_unfetched',
        item: { title: 'Scanne alle Mails nach Newsletter-Quellen...', status: 'processing' }
      })

      // Get ALL registered sources (both enabled AND disabled)
      // This ensures we don't show sources in the dialog that were previously decided
      const { data: allSources, error: allSourcesError } = await supabase
        .from('newsletter_sources')
        .select('email')

      if (allSourcesError) {
        console.error('[Newsletter Fetch] Error fetching all sources:', allSourcesError)
      }

      const allSourceEmailsLower = (allSources || []).map(s => s.email.toLowerCase())
      console.log(`[Newsletter Fetch] All known sources (enabled + disabled): ${allSourceEmailsLower.length}`)
      // Debug: Log some sample emails to verify format
      if (allSourceEmailsLower.length > 0) {
        console.log(`[Newsletter Fetch] Sample source emails: ${allSourceEmailsLower.slice(0, 5).join(', ')}`)
      }

      // Get excluded senders
      const { data: excludedSenders } = await supabase
        .from('excluded_senders')
        .select('email')

      const excludedEmailsLower = (excludedSenders || []).map(e => e.email.toLowerCase())

      // Find the most recent newsletter in daily_repo (actual data, not deleted)
      // This ensures we scan from the newest existing fetch, typically ~24h ago
      const { data: latestFetch } = await supabase
        .from('daily_repo')
        .select('newsletter_date')
        .order('newsletter_date', { ascending: false })
        .limit(1)
        .single()

      // Scan at least the last 2 days to catch new senders
      // Even if last fetch was today, we want to find senders from yesterday too
      const twoDaysAgo = new Date()
      twoDaysAgo.setDate(twoDaysAgo.getDate() - 2)
      twoDaysAgo.setHours(0, 0, 0, 0)

      let scanAfterDate: Date
      if (latestFetch?.newsletter_date) {
        const lastFetchDate = new Date(latestFetch.newsletter_date)
        // Use the earlier of: last fetch date or 2 days ago
        scanAfterDate = lastFetchDate < twoDaysAgo ? lastFetchDate : twoDaysAgo
        console.log(`[Newsletter Fetch] Scanning emails since: ${scanAfterDate.toISOString().split('T')[0]}`)
        send({
          type: 'newsletter',
          phase: 'scanning_unfetched',
          item: { title: `Scanne Mails seit ${scanAfterDate.toISOString().split('T')[0]}...`, status: 'processing' }
        })
      } else {
        // Fallback: scan last 7 days if no data exists
        scanAfterDate = new Date()
        scanAfterDate.setDate(scanAfterDate.getDate() - 7)
        console.log('[Newsletter Fetch] No existing fetches found, scanning last 7 days')
        send({
          type: 'newsletter',
          phase: 'scanning_unfetched',
          item: { title: 'Scanne Mails der letzten 7 Tage...', status: 'processing' }
        })
      }

      console.log(`[Newsletter Fetch] Sources count: ${allSourceEmailsLower.length}, Excluded count: ${excludedEmailsLower.length}`)

      // Scan mail for unique senders since calculated date
      // Limited to 100 messages to avoid timeout (each message requires individual API call)
      const allSenders = await gmailClient.scanUniqueSenders(scanAfterDate, 7, 100)
      console.log(`[Newsletter Fetch] Scanned ${allSenders.length} unique senders from mail`)

      send({
        type: 'newsletter',
        phase: 'scanning_unfetched',
        item: { title: `${allSenders.length} Sender gefunden, filtere...`, status: 'processing' }
      })

      // Filter to only unfetched senders (not in sources, not excluded)
      // Note: We filter against ALL sources (enabled + disabled), not just enabled ones
      let filteredOutAsSource = 0
      let filteredOutAsExcluded = 0

      unfetchedEmails = allSenders
        .filter(sender => {
          const emailLower = sender.email.toLowerCase()
          if (allSourceEmailsLower.includes(emailLower)) {
            filteredOutAsSource++
            return false
          }
          if (excludedEmailsLower.includes(emailLower)) {
            filteredOutAsExcluded++
            return false
          }
          return true
        })
        .map(sender => ({
          email: sender.email,
          name: sender.name,
          count: sender.count,
          subjects: sender.subjects.slice(0, 3),
          latestDate: sender.latestDate.toISOString()
        }))
        .sort((a, b) => b.count - a.count)

      console.log(`[Newsletter Fetch] Filtered: ${filteredOutAsSource} sources, ${filteredOutAsExcluded} excluded, ${unfetchedEmails.length} remaining`)

      // Show result in progress list with breakdown
      if (unfetchedEmails.length > 0) {
        send({
          type: 'newsletter',
          phase: 'scanning_unfetched',
          item: { title: `${unfetchedEmails.length} neue Quellen gefunden (${filteredOutAsSource} bereits Sources, ${filteredOutAsExcluded} excluded)`, status: 'success' }
        })
      } else {
        send({
          type: 'newsletter',
          phase: 'scanning_unfetched',
          item: { title: `Keine neuen Quellen (${filteredOutAsSource} bereits Sources, ${filteredOutAsExcluded} excluded)`, status: 'skipped' }
        })
      }
    } catch (err) {
      console.error('[Newsletter Fetch] Error scanning unfetched emails:', err)
      send({
        type: 'newsletter',
        phase: 'scanning_unfetched',
        item: { title: 'Scan fehlgeschlagen', status: 'error', error: err instanceof Error ? err.message : 'Unbekannter Fehler' }
      })
      // Continue - this is optional functionality
    }

    // Log final stats
    console.log(`[Newsletter Fetch] Complete: ${processedNewsletters} newsletters, ${processedArticles} articles, ${processedEmailNotes} notes, ${skippedNewsletters} skipped, ${errors} errors`)

    // Send unfetched emails if any found
    console.log(`[Newsletter Fetch] Sending unfetched_emails event: ${unfetchedEmails.length} emails`)
    if (unfetchedEmails.length > 0) {
      send({
        type: 'unfetched_emails',
        phase: 'done',
        unfetchedEmails
      })
      console.log(`[Newsletter Fetch] unfetched_emails event sent successfully`)
    } else {
      console.log(`[Newsletter Fetch] No unfetched emails to send`)
    }

    // ========================================
    // PHASE 5: Generate missing embeddings
    // ========================================
    send({
      type: 'embedding_backfill',
      phase: 'embedding_backfill',
      item: { title: 'Generiere fehlende Embeddings...', status: 'processing' }
    })

    try {
      const backfillResult = await backfillMissingEmbeddings(
        50, // batchSize
        2,  // maxBatches: max 100 items per fetch run to avoid timeouts
        (progress) => {
          send({
            type: 'embedding_backfill',
            phase: 'embedding_backfill',
            current: progress.current,
            total: progress.total,
            item: { title: progress.title || 'Embedding...', status: 'processing' }
          })
        }
      )

      if (backfillResult.processed > 0) {
        send({
          type: 'embedding_backfill',
          phase: 'embedding_backfill',
          item: {
            title: `${backfillResult.processed} Embeddings generiert${backfillResult.remaining > 0 ? ` (${backfillResult.remaining} verbleibend)` : ''}`,
            status: 'success'
          }
        })
      } else {
        send({
          type: 'embedding_backfill',
          phase: 'embedding_backfill',
          item: { title: 'Alle Embeddings vorhanden', status: 'skipped' }
        })
      }
    } catch (err) {
      console.error('[Newsletter Fetch] Embedding backfill error:', err)
      send({
        type: 'embedding_backfill',
        phase: 'embedding_backfill',
        item: {
          title: 'Embedding-Backfill fehlgeschlagen',
          status: 'error',
          error: err instanceof Error ? err.message : 'Unbekannter Fehler'
        }
      })
      // Continue - embedding backfill is optional
    }

    // Send completion
    send({
      type: 'complete',
      phase: 'done',
      summary: {
        newsletters: processedNewsletters,
        articles: processedArticles,
        emailNotes: processedEmailNotes,
        errors,
        totalCharacters
      }
    })

    return {
      success: true,
      newsletters: processedNewsletters,
      articles: processedArticles,
      emailNotes: processedEmailNotes,
      errors,
      totalCharacters
    }

  } catch (error) {
    console.error('[Newsletter Fetch] Critical error:', error)
    send({
      type: 'error',
      phase: 'done',
      item: {
        title: 'Kritischer Fehler',
        status: 'error',
        error: error instanceof Error ? error.message : 'Unbekannter Fehler'
      }
    })
    return {
      success: false,
      newsletters: 0,
      articles: 0,
      emailNotes: 0,
      errors: 1,
      totalCharacters: 0
    }
  }
}

/**
 * Extract articles from a batch of URLs. Called by the frontend in chunks.
 */
export async function runArticleExtraction(options: {
  articles: ArticleToExtract[]
  fetchDate: string
  force?: boolean
  globalOffset?: number
  globalTotal?: number
  onProgress?: (event: FetchProgress) => void
}): Promise<{ articles: number; errors: number; totalCharacters: number; errorLog: Array<{ url: string; title: string; newsletter: string; error: string }> }> {
  const { articles, fetchDate, force, globalOffset = 0, globalTotal, onProgress } = options
  const send = (event: FetchProgress) => onProgress?.(event)
  const supabase = createAdminClient()
  const total = globalTotal || articles.length

  let processedArticles = 0
  let errors = 0
  let totalCharacters = 0
  const errorLog: Array<{ url: string; title: string; newsletter: string; error: string }> = []

  const totalBatches = Math.ceil(articles.length / BATCH_SIZE)

  send({
    type: 'article',
    phase: 'extracting',
    current: globalOffset,
    total,
    item: { title: `Extrahiere ${articles.length} Artikel...`, status: 'processing' }
  })

  for (let batchStart = 0; batchStart < articles.length; batchStart += BATCH_SIZE) {
    // Small delay between batches to avoid rate-limiting from news sites
    if (batchStart > 0) {
      await new Promise(r => setTimeout(r, 1500))
    }

    const batch = articles.slice(batchStart, batchStart + BATCH_SIZE)
    const batchNum = Math.floor(batchStart / BATCH_SIZE) + 1

    const batchResults = await Promise.all(batch.map(async (article, batchIndex) => {
      const localIndex = batchStart + batchIndex
      const globalIndex = globalOffset + localIndex
      try {
        const { data: existingArticle } = await supabase
          .from('daily_repo')
          .select('id')
          .eq('source_url', article.url)
          .single()

        if (existingArticle) {
          if (force) {
            await supabase.from('daily_repo').delete().eq('id', existingArticle.id)
          } else {
            return { globalIndex, article, status: 'skipped' as const, title: article.title, url: article.url }
          }
        }

        // ── Attempt 1: Readability extraction ──
        const extracted = await extractArticleContent(article.url)

        if (extracted && extracted.content) {
          const resolvedUrl = extracted.finalUrl || article.url

          if (!isLikelyArticleUrl(resolvedUrl)) {
            return {
              globalIndex, article, status: 'skipped' as const,
              title: extracted.title || article.title, url: resolvedUrl,
              error: 'Resolved URL is not an article'
            }
          }

          if (isArticleTooOld(extracted.publishedDate, 48)) {
            const ageInfo = extracted.publishedDate
              ? ` (${Math.round((Date.now() - extracted.publishedDate.getTime()) / (1000 * 60 * 60 * 24))} Tage alt)`
              : ''
            return {
              globalIndex, article, status: 'skipped' as const,
              title: extracted.title || article.title, url: article.url,
              error: `Artikel zu alt${ageInfo}`
            }
          }

          if (extracted.finalUrl) {
            const { data: existingResolved } = await supabase
              .from('daily_repo')
              .select('id')
              .eq('source_url', resolvedUrl)
              .single()

            if (existingResolved && !force) {
              return { globalIndex, article, status: 'skipped' as const, title: extracted.title || article.title, url: resolvedUrl }
            }
          }

          await supabase
            .from('daily_repo')
            .insert({
              source_type: 'article',
              source_url: sanitizeUrl(resolvedUrl),
              source_email: article.newsletterEmail,
              title: extracted.title || article.title,
              content: extracted.content,
              newsletter_date: fetchDate,
              email_received_at: new Date().toISOString(),
            })

          return {
            globalIndex, article, status: 'success' as const,
            title: extracted.title || article.title, url: resolvedUrl,
            contentLength: extracted.content.length
          }
        }

        // ── Attempt 2: markdown.new fallback ──
        const decodedUrl = decodeTrackingUrl(article.url)

        if (!isLikelyArticleUrl(decodedUrl)) {
          return {
            globalIndex, article, status: 'skipped' as const,
            title: article.title, url: decodedUrl,
            error: 'Decoded URL is not an article'
          }
        }

        const markdownResult = await extractViaMarkdownNew(decodedUrl !== article.url ? decodedUrl : article.url)

        if (markdownResult && markdownResult.content) {
          const insertUrl = decodedUrl !== article.url ? decodedUrl : article.url
          await supabase
            .from('daily_repo')
            .insert({
              source_type: 'article',
              source_url: sanitizeUrl(insertUrl),
              source_email: article.newsletterEmail,
              title: markdownResult.title || article.title,
              content: markdownResult.content,
              newsletter_date: fetchDate,
              email_received_at: new Date().toISOString(),
            })

          return {
            globalIndex, article, status: 'success' as const,
            title: markdownResult.title || article.title, url: insertUrl,
            contentLength: markdownResult.content.length
          }
        }

        // ── Attempt 3: Newsletter snippet text fallback ──
        if (article.snippetText && article.snippetText.length > 50) {
          await supabase
            .from('daily_repo')
            .insert({
              source_type: 'article',
              source_url: sanitizeUrl(article.url),
              source_email: article.newsletterEmail,
              title: article.title,
              content: article.snippetText,
              newsletter_date: fetchDate,
              email_received_at: new Date().toISOString(),
            })

          return {
            globalIndex, article, status: 'success' as const,
            title: article.title, url: article.url,
            contentLength: article.snippetText.length
          }
        }

        return { globalIndex, article, status: 'error' as const, title: article.title, url: article.url, error: 'Alle 3 Extraktionsmethoden fehlgeschlagen' }
      } catch (err) {
        return {
          globalIndex, article, status: 'error' as const,
          title: article.title, url: article.url,
          error: err instanceof Error ? err.message : 'Extraction failed'
        }
      }
    }))

    for (const result of batchResults) {
      if (result.status === 'success') {
        processedArticles++
        totalCharacters += result.contentLength || 0
      } else if (result.status === 'error') {
        errors++
        errorLog.push({
          url: result.url,
          title: result.title,
          newsletter: result.article.newsletterTitle,
          error: result.error || 'Unbekannter Fehler',
        })
      }
      send({
        type: 'article',
        phase: 'extracting',
        current: result.globalIndex + 1,
        total,
        batch: { current: batchNum, total: totalBatches },
        item: {
          title: result.title,
          url: result.url,
          status: result.status,
          error: result.error
        }
      })
    }
  }

  send({
    type: 'complete',
    phase: 'done',
    summary: { newsletters: 0, articles: processedArticles, emailNotes: 0, errors, totalCharacters }
  })

  if (errorLog.length > 0) {
    console.log(`[Article Extraction] ${errorLog.length} errors:`)
    for (const err of errorLog.slice(0, 10)) {
      console.log(`  - ${err.title.slice(0, 50)}: ${err.error}`)
    }
    if (errorLog.length > 10) console.log(`  ... and ${errorLog.length - 10} more`)
  }

  return { articles: processedArticles, errors, totalCharacters, errorLog }
}
