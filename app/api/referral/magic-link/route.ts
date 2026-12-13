import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { getResend, FROM_EMAIL, BASE_URL } from '@/lib/resend/client'
import { ensureReferralCode } from '@/lib/referrals/service'
import { checkRateLimit, getClientIP, rateLimiters } from '@/lib/rate-limit'
import { requireValidOrigin } from '@/lib/security/origin-check'
import { mintSubscriberToken } from '@/lib/newsletter/access-tokens'
import { readJsonBody, BoundedBodyError } from '@/lib/security/bounded-body'

const standardLimiter = rateLimiters.standard()
const recipientCooldownLimiter = rateLimiters.referralRecipientCooldown()

const REFERRAL_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Schickt dem Inhaber einer (aktiven) Abo-Adresse einen Link zu seiner persönlichen
 *  Empfehlungs-Übersicht. Antwortet immer mit success (gegen E-Mail-Enumeration). */
export async function POST(request: NextRequest) {
  const originError = requireValidOrigin(request)
  if (originError) return originError

  const clientIP = getClientIP(request)
  const rl = await checkRateLimit(`referral-magic:${clientIP}`, standardLimiter ?? undefined)
  if (!rl.success) return NextResponse.json({ error: 'rate_limited' }, { status: 429 })

  let body: { email?: string; lang?: string }
  try {
    const rawBody = await readJsonBody(request, 8 * 1024)
    body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as { email?: string; lang?: string }
  } catch (err) {
    if (err instanceof BoundedBodyError && err.code === 'BODY_TOO_LARGE') {
      return NextResponse.json({ error: 'payload_too_large' }, { status: 413 })
    }
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 })
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const lang = typeof body.lang === 'string' && /^[a-z]{2,4}$/.test(body.lang) ? body.lang : 'de'
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'invalid_email' }, { status: 400 })
  }

  // Per-recipient cooldown against inbox flooding across rotated IPs (#16).
  // Always return identical 200 success response to preserve anti-enumeration.
  const emailHash = createHash('sha256').update(email).digest('hex').slice(0, 24)
  const recipientRl = await checkRateLimit(`referral-magic-email:${emailHash}`, recipientCooldownLimiter ?? undefined, {
    failClosedOnError: true,
  })
  if (!recipientRl.success) {
    return NextResponse.json({ success: true })
  }

  const supabase = createAdminClient()
  const { data: sub } = await supabase
    .from('subscribers')
    .select('id, status')
    .eq('email', email)
    .maybeSingle()

  if (sub && sub.status === 'active') {
    await ensureReferralCode(sub.id)

    // Scoped token instead of the subscriber UUID (SEC-001): this link is
    // mailed out, so it ends up in inboxes, logs and Referer headers - it
    // must not also authorise unsubscribing or changing preferences.
    const referral = mintSubscriberToken(sub.id, 'referral', new Date(Date.now() + REFERRAL_TTL_MS))
    const { error: tokenError } = await supabase
      .from('subscriber_action_tokens')
      .insert(referral.row)

    if (tokenError) {
      console.error('[referral magic-link] token insert failed:', tokenError)
      return NextResponse.json({ success: true })
    }

    const url = `${BASE_URL}/${lang}/referral?token=${referral.rawToken}`
    try {
      await getResend().emails.send({
        from: FROM_EMAIL,
        to: email,
        subject: lang === 'de' ? 'Dein Synthszr-Empfehlungslink' : 'Your Synthszr referral link',
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;color:#111827">
          <p>${lang === 'de' ? 'Hier ist der Link zu deiner persönlichen Empfehlungs-Übersicht:' : 'Here is the link to your personal referral overview:'}</p>
          <p><a href="${url}" style="display:inline-block;background:#111827;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${lang === 'de' ? 'Meine Empfehlungen ansehen' : 'View my referrals'}</a></p>
          <p style="color:#6b7280;font-size:13px">${lang === 'de' ? 'Falls du das nicht angefordert hast, ignoriere diese Mail einfach.' : 'If you did not request this, just ignore this email.'}</p>
        </div>`,
      })
    } catch (err) {
      console.error('[referral magic-link] send failed:', err)
    }
  }

  // Immer success — verrät nicht, ob die Adresse existiert.
  return NextResponse.json({ success: true })
}
