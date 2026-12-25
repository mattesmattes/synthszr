import { createHash } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getResend, FROM_EMAIL, BASE_URL } from '@/lib/resend/client'
import { ConfirmationEmail, getConfirmationSubject } from '@/lib/resend/templates/confirmation'
import { render } from '@react-email/components'
import { logIfUnexpected } from '@/lib/supabase/error-handling'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'
import { requireValidOrigin } from '@/lib/security/origin-check'
import { readJsonBody, BoundedBodyError } from '@/lib/security/bounded-body'
import { trackReferral, generateReferralCode } from '@/lib/referrals/service'
import { mintSubscriberToken } from '@/lib/newsletter/access-tokens'

// Newsletter rate limiter: 10 requests per hour per IP (anti-spam)
const newsletterLimiter = rateLimiters.newsletter()

const CONFIRMATION_TTL_MS = 48 * 60 * 60 * 1000

/**
 * Every request carrying a syntactically valid address gets exactly this
 * response (SEC-001). Previously an already-subscribed address answered 409
 * and a new one answered 200 with the subscriber UUID, which turned this
 * endpoint into both a membership oracle and a source of credentials: submit
 * a guessed address, learn whether it is subscribed.
 */
const ACCEPTED_RESPONSE = {
  success: true,
  message: 'If this address can be subscribed, a confirmation email has been sent.',
}

const VALID_LANGUAGE_RE = /^[a-z]{2,5}(?:-[a-z0-9]{2,8})?$/i

function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++
      } else {
        return true
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

function accepted() {
  return NextResponse.json(ACCEPTED_RESPONSE, {
    status: 202,
    headers: { 'Cache-Control': 'no-store' },
  })
}

/**
 * Issue a fresh confirmation link. The raw token exists only in the mail;
 * the database sees a hash. Any earlier confirm token for this subscriber is
 * dropped first, so a resend invalidates the previous link.
 */
async function issueConfirmation(
  supabase: ReturnType<typeof createAdminClient>,
  subscriberId: string,
  email: string,
  language: string,
) {
  const confirmation = mintSubscriberToken(
    subscriberId,
    'confirm',
    new Date(Date.now() + CONFIRMATION_TTL_MS),
  )

  await supabase
    .from('subscriber_action_tokens')
    .delete()
    .eq('subscriber_id', subscriberId)
    .eq('purpose', 'confirm')

  const { error } = await supabase.from('subscriber_action_tokens').insert(confirmation.row)
  if (error) {
    console.error('Subscribe token insert error:', error)
    return
  }

  await sendConfirmationEmail(email, confirmation.rawToken, language)
}

export async function POST(request: NextRequest) {
  try {
    // CSRF protection: verify request comes from our domain
    const originError = requireValidOrigin(request)
    if (originError) return originError

    // Rate limit check - 10 requests per hour per IP to prevent spam (fail-closed on Redis errors)
    const clientIP = getClientIP(request)
    const rateLimitResult = await checkRateLimit(`newsletter:${clientIP}`, newsletterLimiter ?? undefined, {
      failClosedOnError: true,
    })

    if (!rateLimitResult.success) {
      return rateLimitResponse(rateLimitResult)
    }
    let rawBody: unknown
    try {
      rawBody = await readJsonBody(request, 8 * 1024)
    } catch (err) {
      if (err instanceof BoundedBodyError) {
        return NextResponse.json(
          { error: err.code === 'BODY_TOO_LARGE' ? 'Payload too large' : 'Invalid JSON' },
          { status: err.code === 'BODY_TOO_LARGE' ? 413 : 400 }
        )
      }
      throw err
    }
    const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>
    const { email, name, language = 'de', ref } = body

    if (
      language !== undefined &&
      language !== null &&
      (typeof language !== 'string' ||
        /[\x00-\x1F\x7F]/.test(language) ||
        hasLoneSurrogate(language) ||
        !VALID_LANGUAGE_RE.test(language.trim()))
    ) {
      return NextResponse.json(
        { error: 'Invalid language' },
        { status: 400 }
      )
    }
    const langStr = typeof language === 'string' ? language.trim().toLowerCase() : 'de'

    const rawRef = typeof ref === 'string' ? ref.trim().slice(0, 32) : ''
    if (/[\x00-\x1F\x7F]/.test(rawRef) || hasLoneSurrogate(rawRef)) {
      return NextResponse.json(
        { error: 'Invalid referral code' },
        { status: 400 }
      )
    }
    const refCode = rawRef

    if (!email || typeof email !== 'string' || /[\x00-\x1F\x7F]/.test(email) || hasLoneSurrogate(email)) {
      return NextResponse.json(
        { error: 'Email address required' },
        { status: 400 }
      )
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { error: 'Invalid email address' },
        { status: 400 }
      )
    }

    // Validate optional name BEFORE querying existing subscribers (#26):
    // otherwise DB-invalid values (e.g. NUL bytes, control chars, or lone surrogates) would return 202
    // for existing subscribers and 500 for unknown emails, creating a membership oracle.
    let cleanName: string | null = null
    if (name !== undefined && name !== null) {
      if (typeof name !== 'string' || /[\x00-\x1F\x7F]/.test(name) || hasLoneSurrogate(name)) {
        return NextResponse.json(
          { error: 'Invalid name' },
          { status: 400 }
        )
      }
      const trimmedName = name.trim()
      if (trimmedName.length > 120) {
        return NextResponse.json(
          { error: 'Invalid name' },
          { status: 400 }
        )
      }
      cleanName = trimmedName || null
    }

    // Per-email cooldown against confirmation-mail bombing across rotated IPs.
    // Returns the same 202 accepted response to avoid turning this into an oracle.
    const normalizedEmail = email.trim().toLowerCase()
    const emailHash = createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 24)
    const emailRl = await checkRateLimit(`newsletter-email:${emailHash}`, newsletterLimiter ?? undefined, {
      failClosedOnError: true,
    })
    if (!emailRl.success) {
      return accepted()
    }

    const supabase = createAdminClient()

    // Validate requested language against active rows in public.languages before
    // querying existing subscribers so it cannot act as a membership oracle.
    let resolvedLang = langStr
    if (resolvedLang !== 'de') {
      const { data: langRow } = await supabase
        .from('languages')
        .select('code, is_active')
        .eq('code', resolvedLang)
        .maybeSingle()
      const row = langRow as { code?: string; is_active?: boolean } | null
      if (!row || row.is_active === false) {
        return NextResponse.json(
          { error: 'Invalid language' },
          { status: 400 }
        )
      }
    }

    // Check if email already exists
    const { data: existing, error: existingError } = await supabase
      .from('subscribers')
      .select('id, status, preferences')
      .eq('email', normalizedEmail)
      .single()

    logIfUnexpected('newsletter/subscribe', existingError)

    if (existing) {
      // Already subscribed or permanently bounced: do nothing and answer with
      // the exact same 202 accepted response to prevent membership enumeration.
      if (existing.status === 'active' || existing.status === 'bounced') {
        return accepted()
      }

      const existingPrefs =
        existing.preferences && typeof existing.preferences === 'object' && !Array.isArray(existing.preferences)
          ? (existing.preferences as Record<string, unknown>)
          : {}
      const mergedPrefs = { ...existingPrefs, language: resolvedLang }

      // Reactivate if unsubscribed
      if (existing.status === 'unsubscribed') {
        const { error: reactivateError } = await supabase
          .from('subscribers')
          .update({
            status: 'pending',
            confirmation_sent_at: new Date().toISOString(),
            unsubscribed_at: null,
            updated_at: new Date().toISOString(),
            preferences: mergedPrefs,
          })
          .eq('id', existing.id)

        if (reactivateError) {
          console.error('Subscribe reactivate error:', reactivateError)
        } else {
          await issueConfirmation(supabase, existing.id, email, resolvedLang)
        }
        return accepted()
      }

      // Resend confirmation if pending
      if (existing.status === 'pending') {
        const { error: pendingError } = await supabase
          .from('subscribers')
          .update({
            confirmation_sent_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            preferences: mergedPrefs,
          })
          .eq('id', existing.id)

        if (pendingError) {
          console.error('Subscribe pending update error:', pendingError)
        } else {
          await issueConfirmation(supabase, existing.id, email, resolvedLang)
        }
        return accepted()
      }
    }

    // Create new subscriber
    const { data: newSubscriber, error: insertError } = await supabase
      .from('subscribers')
      .insert({
        email: normalizedEmail,
        name: cleanName,
        status: 'pending',
        confirmation_sent_at: new Date().toISOString(),
        preferences: { language: resolvedLang },
        referral_code: generateReferralCode(),
      })
      .select('id')
      .single()

    if (insertError || !newSubscriber?.id) {
      console.error('Subscribe insert error:', insertError)
      return NextResponse.json(
        { error: 'Error saving subscription' },
        { status: 500 }
      )
    }

    // Empfehlung verbuchen (pending bis Opt-In); ignoriert unbekannten Code/Self-Referral.
    if (refCode) {
      await trackReferral(refCode, email, newSubscriber.id)
    }

    await issueConfirmation(supabase, newSubscriber.id, email, resolvedLang)

    // The new subscriber's id stays server-side.
    return accepted()
  } catch (error) {
    console.error('Subscribe error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

async function sendConfirmationEmail(email: string, token: string, language: string = 'de') {
  const confirmationUrl = `${BASE_URL}/api/newsletter/confirm?token=${token}`

  const html = await render(ConfirmationEmail({ confirmationUrl, locale: language }))
  const subject = getConfirmationSubject(language)

  await getResend().emails.send({
    from: FROM_EMAIL,
    to: email,
    subject,
    html,
  })
}
