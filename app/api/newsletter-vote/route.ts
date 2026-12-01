import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit, getClientIP, rateLimiters } from '@/lib/rate-limit'
import { resolveSubscriberToken } from '@/lib/newsletter/access-tokens'
import { sealReaderSession, READER_COOKIE_NAME } from '@/lib/comments/reader-session'
import { type PostSource } from '@/lib/comments/service'
import { escapeHtml } from '@/lib/email/tiptap-html-renderer'
import { verifyOrigin } from '@/lib/security/origin-check'
import { SITE_URL } from '@/lib/seo/site'

/**
 * Take-Barometer AUS DEM NEWSLETTER: ein Klick auf 👍/👎 in der Mail.
 *
 * Zweistufiges Verfahren gegen GET-CSRF, Session-Fixation und Mail-Scanner:
 * - GET zeigt eine schlanke Bestätigungsseite ohne DB-Mutation oder Reader-Cookie
 *   (setzt lediglich ein kurzlebiges HttpOnly-Nonce-Cookie für den POST).
 * - POST prüft Origin/Referer (verifyOrigin) und das Double-Submit-Nonce-Cookie,
 *   verbucht die Stimme in `take_feedback`, setzt (sofern noch kein Reader-Cookie
 *   vorliegt) die 2h-Lesersitzung und leitet per 303 auf den Artikel weiter.
 */
export const runtime = 'nodejs'

const VOTE_SESSION_TTL_SECONDS = 2 * 60 * 60
const VOTE_NONCE_COOKIE_NAME = 'synthszr_vote_nonce'
const VOTE_NONCE_TTL_SECONDS = 10 * 60

const paramsSchema = z.object({
  v: z.enum(['agree', 'disagree']),
  s: z.string().min(1).max(200),
  slug: z.string().min(1).max(200),
  l: z.string().regex(/^[a-z]{2,3}$/),
  ct: z.string().min(1).max(200),
})

function subscriberVoterHash(subscriberId: string): string {
  return createHash('sha256').update(`newsletter-vote:${subscriberId}`).digest('hex')
}

function redirectToArticle(lang: string, slug: string, anchor?: string, openTake = false): string {
  const base = `${SITE_URL}/${lang}/posts/${encodeURIComponent(slug)}`
  if (!anchor) return base
  const query = openTake ? `?take=${encodeURIComponent(anchor)}` : ''
  return `${base}${query}#${encodeURIComponent(anchor)}`
}

function noncesMatch(cookieVal: string | undefined, formVal: string | undefined): boolean {
  if (!cookieVal || !formVal || cookieVal.length > 128) return false
  const a = Buffer.from(cookieVal, 'utf8')
  const b = Buffer.from(formVal, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function renderConfirmationHtml(params: z.infer<typeof paramsSchema>, nonce: string, articleUrl: string): string {
  const isDe = params.l === 'de'
  const isAgree = params.v === 'agree'
  const voteEmoji = isAgree ? '👍' : '👎'
  const heading = isDe
    ? `${voteEmoji} Stimme bestätigen`
    : `${voteEmoji} Confirm your vote`
  const subcopy = isDe
    ? (isAgree ? '„Sehe ich auch so“ im Synthszr Newsletter verbuchen.' : '„Sehe ich anders“ im Synthszr Newsletter verbuchen.')
    : (isAgree ? 'Record “Agree” on this Synthszr Newsletter section.' : 'Record “Disagree” on this Synthszr Newsletter section.')
  const ctaLabel = isDe ? 'Stimme jetzt absenden' : 'Submit vote'
  const skipLabel = isDe ? 'Ohne Abstimmung zum Artikel' : 'Go to article without voting'

  return `<!DOCTYPE html>
<html lang="${escapeHtml(params.l)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(heading)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #fafaf9; color: #111; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #fff; border: 1px solid #e5e5e5; border-radius: 12px; padding: 28px; box-shadow: 0 2px 10px rgba(0,0,0,0.04); text-align: center; }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; color: #525252; margin: 0 0 20px; line-height: 1.5; }
    button { background: #111; color: #fff; border: 0; border-radius: 8px; padding: 12px 20px; font-size: 15px; font-weight: 600; cursor: pointer; width: 100%; }
    button:hover { background: #262626; }
    .skip { display: inline-block; margin-top: 14px; font-size: 13px; color: #525252; text-decoration: underline; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(subcopy)}</p>
    <form method="POST" action="/api/newsletter-vote">
      <input type="hidden" name="v" value="${escapeHtml(params.v)}" />
      <input type="hidden" name="s" value="${escapeHtml(params.s)}" />
      <input type="hidden" name="slug" value="${escapeHtml(params.slug)}" />
      <input type="hidden" name="l" value="${escapeHtml(params.l)}" />
      <input type="hidden" name="ct" value="${escapeHtml(params.ct)}" />
      <input type="hidden" name="nonce" value="${escapeHtml(nonce)}" />
      <button type="submit">${escapeHtml(ctaLabel)}</button>
    </form>
    <a class="skip" href="${escapeHtml(articleUrl)}">${escapeHtml(skipLabel)}</a>
  </main>
</body>
</html>`
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const parsed = paramsSchema.safeParse(Object.fromEntries(searchParams))

  if (!parsed.success) {
    return NextResponse.redirect(SITE_URL, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  }
  const { s: sectionAnchor, slug, l: lang, ct } = parsed.data
  const ziel = redirectToArticle(lang, slug, sectionAnchor)

  const ip = getClientIP(request)
  const rl = await checkRateLimit(`newsletter-vote:${ip}`, rateLimiters.relaxed() ?? undefined)
  if (!rl.success) return NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })

  // Ignore speculative browser/mail-scanner prefetch requests on GET
  const purpose = (request.headers.get('sec-purpose') || request.headers.get('purpose') || '').toLowerCase()
  const fetchDest = (request.headers.get('sec-fetch-dest') || '').toLowerCase()
  if (purpose.includes('prefetch') || (fetchDest && fetchDest !== 'document')) {
    return NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  }

  // Read-only pre-check: valid ct + published post before rendering confirmation form
  const resolved = await resolveSubscriberToken(ct, 'comment', { consume: false })
  if (!resolved?.subscriberId) {
    return NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  }

  const supabase = createAdminClient()
  const { data: postRow } = await supabase
    .from('generated_posts')
    .select('id')
    .eq('slug', slug)
    .eq('status', 'published')
    .maybeSingle()
  const postId = (postRow as { id: string } | null)?.id
  if (!postId) {
    return NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  }

  const nonce = randomBytes(16).toString('hex')
  const html = renderConfirmationHtml(parsed.data, nonce, ziel)
  const res = new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  })
  res.cookies.set(VOTE_NONCE_COOKIE_NAME, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: VOTE_NONCE_TTL_SECONDS,
    path: '/api/newsletter-vote',
  })
  return res
}

export async function POST(request: NextRequest) {
  const originCheck = verifyOrigin(request)
  if (!originCheck.valid) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.redirect(SITE_URL, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  }

  const raw: Record<string, string> = {}
  for (const key of ['v', 's', 'slug', 'l', 'ct', 'nonce']) {
    const val = formData.get(key)
    if (typeof val === 'string') raw[key] = val
  }

  const parsed = paramsSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.redirect(SITE_URL, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  }
  const { v: vote, s: sectionAnchor, slug, l: lang, ct } = parsed.data
  const ziel = redirectToArticle(lang, slug, sectionAnchor)

  const cookieNonce = request.cookies.get(VOTE_NONCE_COOKIE_NAME)?.value
  if (!noncesMatch(cookieNonce, raw.nonce)) {
    const rejectRes = NextResponse.json(
      { error: 'Invalid or expired vote confirmation token' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    )
    rejectRes.cookies.delete({ name: VOTE_NONCE_COOKIE_NAME, path: '/api/newsletter-vote' })
    return rejectRes
  }

  const ip = getClientIP(request)
  const rl = await checkRateLimit(`newsletter-vote:${ip}`, rateLimiters.relaxed() ?? undefined)
  if (!rl.success) {
    const res = NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })
    res.cookies.delete({ name: VOTE_NONCE_COOKIE_NAME, path: '/api/newsletter-vote' })
    return res
  }

  const resolved = await resolveSubscriberToken(ct, 'comment', { consume: false })
  if (!resolved?.subscriberId) {
    const res = NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })
    res.cookies.delete({ name: VOTE_NONCE_COOKIE_NAME, path: '/api/newsletter-vote' })
    return res
  }

  const supabase = createAdminClient()
  const postSource: PostSource = 'generated_posts'
  const { data: postRow } = await supabase
    .from('generated_posts')
    .select('id')
    .eq('slug', slug)
    .eq('status', 'published')
    .maybeSingle()
  const postId = (postRow as { id: string } | null)?.id
  if (!postId) {
    const res = NextResponse.redirect(ziel, { status: 303, headers: { 'Cache-Control': 'no-store' } })
    res.cookies.delete({ name: VOTE_NONCE_COOKIE_NAME, path: '/api/newsletter-vote' })
    return res
  }

  const { error } = await supabase.from('take_feedback').upsert({
    post_source: postSource,
    post_id: postId,
    section_anchor: sectionAnchor,
    vote,
    voter_hash: subscriberVoterHash(resolved.subscriberId),
  }, { onConflict: 'post_source,post_id,section_anchor,voter_hash' })
  if (error) {
    console.error('[NewsletterVote] Upsert fehlgeschlagen:', error.message)
  }

  const res = NextResponse.redirect(redirectToArticle(lang, slug, sectionAnchor, true), {
    status: 303,
    headers: { 'Cache-Control': 'no-store' },
  })
  res.cookies.delete({ name: VOTE_NONCE_COOKIE_NAME, path: '/api/newsletter-vote' })

  const existingCookie = request.cookies.get(READER_COOKIE_NAME)?.value
  if (!existingCookie) {
    const expiresAt = new Date(Date.now() + VOTE_SESSION_TTL_SECONDS * 1000)
    res.cookies.set(READER_COOKIE_NAME, sealReaderSession(resolved.subscriberId, expiresAt), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: VOTE_SESSION_TTL_SECONDS,
      path: '/',
    })
  }
  return res
}
