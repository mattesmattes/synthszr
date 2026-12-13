/**
 * GET /api/admin/smalltalk-topic
 *
 * Fetches the most recent Gmail email with subject "+smalltalk"
 * from the last 36 hours and returns its body as the preloaded
 * smalltalk topic for podcast script generation.
 *
 * Returns: { topic: string | null }
 */

import { NextResponse } from 'next/server'
import { GmailClient } from '@/lib/gmail/client'
import { loadAllowedGmailRefreshToken } from '@/lib/gmail/oauth'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { getAllowedIngestionSenders, isAllowedIngestionSender } from '@/lib/security/ingestion-allowlist'
import { NextRequest } from 'next/server'

const MAX_AGE_HOURS = 36

/**
 * Strip HTML tags and decode common entities for plain text fallback
 */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    // gmail_tokens ist RLS-gesperrt → service_role statt anon
    const supabase = createAdminClient()

    const tokenResult = await loadAllowedGmailRefreshToken(supabase)
    if (!tokenResult.ok) {
      return NextResponse.json({
        topic: null,
        reason: tokenResult.reason === 'wrong_account' ? 'gmail_wrong_account' : 'gmail_not_connected',
      })
    }

    const allowedSenders = getAllowedIngestionSenders()
    if (!allowedSenders || allowedSenders.size === 0) {
      console.warn('[Smalltalk Topic] No allowed ingestion senders configured; failing closed')
      return NextResponse.json({ topic: null, reason: 'no_allowed_senders' })
    }

    const gmail = new GmailClient(tokenResult.refreshToken)

    // Search for emails with "+smalltalk" in subject from allowlisted senders only, last 36h
    const rawEmails = await gmail.fetchEmailsBySubject(
      Array.from(allowedSenders),
      '+smalltalk',
      5,
      MAX_AGE_HOURS,
    )
    const emails = rawEmails.filter((e) => {
      if (isAllowedIngestionSender(e.from)) return true
      console.warn(`[Smalltalk Topic] Skipping non-allowlisted +smalltalk sender: ${e.from}`)
      return false
    })

    if (emails.length === 0) {
      return NextResponse.json({ topic: null, reason: 'no_email_found' })
    }

    const email = emails[0]

    // Verify age (double-check, fetchEmailsBySubject uses hoursBack internally)
    const ageMs = Date.now() - email.date.getTime()
    if (ageMs > MAX_AGE_HOURS * 60 * 60 * 1000) {
      return NextResponse.json({ topic: null, reason: 'email_too_old' })
    }

    // Extract topic text: prefer plain text, fall back to stripped HTML
    const rawText = email.textBody || (email.htmlBody ? stripHtml(email.htmlBody) : null)
    if (!rawText?.trim()) {
      return NextResponse.json({ topic: null, reason: 'empty_body' })
    }

    // Use the body as the topic (trim whitespace, take first 500 chars)
    const topic = rawText.trim().slice(0, 500)

    return NextResponse.json({ topic, emailDate: email.date.toISOString() })
  } catch (error) {
    console.error('[Smalltalk Topic] Error:', error)
    return NextResponse.json({ topic: null, reason: 'error' })
  }
}
