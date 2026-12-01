import { NextRequest, NextResponse } from 'next/server'
import { createHmac } from 'crypto'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { readJsonBody, BoundedBodyError } from '@/lib/security/bounded-body'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'
import { verifyOrigin } from '@/lib/security/origin-check'

function hashTelemetrySession(ip: string, userAgent: string): string {
  const secret = process.env.ANALYTICS_HASH_SECRET || process.env.AGENT_IP_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY || 'synthszr'
  return createHmac('sha256', secret).update(`analytics-session-v1:${ip}:${userAgent}`).digest('hex')
}

const MAX_BODY_BYTES = 8 * 1024

// Relaxed rate limiter: 100 requests per minute per IP (public write endpoint)
const relaxedLimiter = rateLimiters.relaxed()

const eventSchema = z.object({
  eventType: z.enum(['page_view', 'stock_ticker_click', 'synthszr_vote_click', 'synthszr_analysis_click', 'podcast_play']),
  path: z.string().max(500).optional(),
  company: z.string().max(200).optional(),
  locale: z.enum(['de', 'en', 'cs', 'nds', 'fr']).default('de'),
}).strict()

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get('origin') && !verifyOrigin(request).valid) {
      return NextResponse.json({ tracked: false, error: 'Invalid origin' }, { status: 403 })
    }

    const contentType = (request.headers.get('content-type') || '').toLowerCase()
    if (!contentType.startsWith('application/json')) {
      return NextResponse.json({ tracked: false, error: 'Unsupported content type' }, { status: 415 })
    }

    // Rate limit first — a blocked request never parses the body or touches the DB.
    const ip = getClientIP(request)
    const rateLimit = await checkRateLimit(`track-event:${ip}`, relaxedLimiter ?? undefined)
    if (!rateLimit.success) {
      return rateLimitResponse(rateLimit)
    }

    let rawBody: unknown
    try {
      rawBody = await readJsonBody(request, MAX_BODY_BYTES)
    } catch (err) {
      if (err instanceof BoundedBodyError && err.code === 'BODY_TOO_LARGE') {
        return NextResponse.json({ tracked: false, error: 'Payload too large' }, { status: 413 })
      }
      return NextResponse.json({ tracked: false, error: 'Invalid JSON' }, { status: 400 })
    }

    const parsed = eventSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json({ tracked: false, error: 'Invalid event payload' }, { status: 400 })
    }

    const { eventType, path, company, locale } = parsed.data

    // Build anonymous keyed session hash from IP + User-Agent
    const userAgent = request.headers.get('user-agent') || ''
    const sessionHash = hashTelemetrySession(ip, userAgent)

    const supabase = createAdminClient()

    const { error } = await supabase.from('analytics_events').insert({
      event_type: eventType,
      path: path ?? null,
      company: company ?? null,
      session_hash: sessionHash,
      locale,
    })

    if (error) {
      console.error('[Track] Insert failed:', error.message, { eventType, path })
      return NextResponse.json({ tracked: false })
    }

    return NextResponse.json({ tracked: true })
  } catch (err) {
    console.error('[Track] Unexpected error:', err)
    return NextResponse.json({ tracked: false })
  }
}
