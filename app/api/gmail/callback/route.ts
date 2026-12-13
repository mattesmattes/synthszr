import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import {
  getTokensFromCode,
  GMAIL_OAUTH_STATE_COOKIE,
  getRequiredGmailAccount,
  isAllowedGmailAccount,
} from '@/lib/gmail/oauth'
import { GmailClient } from '@/lib/gmail/client'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'

export async function GET(request: NextRequest) {
  // Auth-Gate: Nur ein eingeloggter Admin darf den OAuth-Callback verarbeiten.
  // Ohne diesen Check könnte ein Fremder mit eigenem OAuth-code das
  // gespeicherte Gmail-Token überschreiben (Account-Injection/DoS). Der
  // legitime Flow läuft im eingeloggten Admin-Browser, das Cookie ist da.
  const session = await getSession()
  if (!session) {
    return NextResponse.redirect(new URL('/login?redirect=/admin/settings', request.url))
  }

  const searchParams = request.nextUrl.searchParams
  const code = searchParams.get('code')
  const error = searchParams.get('error')
  const state = searchParams.get('state')

  // CSRF-Schutz: state aus der Query gegen das beim Initiieren gesetzte
  // Cookie prüfen. Bei Fehlen/Mismatch keine Token-Verarbeitung.
  const cookieStore = await cookies()
  const storedState = cookieStore.get(GMAIL_OAUTH_STATE_COOKIE)?.value
  cookieStore.delete(GMAIL_OAUTH_STATE_COOKIE)

  if (!state || !storedState || state !== storedState) {
    console.error('Gmail OAuth state mismatch')
    return NextResponse.redirect(
      new URL('/admin/settings?error=invalid_state', request.url)
    )
  }

  // Handle error from Google
  if (error) {
    console.error('OAuth error:', error)
    return NextResponse.redirect(
      new URL('/admin/settings?error=oauth_denied', request.url)
    )
  }

  if (!code) {
    return NextResponse.redirect(
      new URL('/admin/settings?error=no_code', request.url)
    )
  }

  try {
    // Exchange code for tokens
    const tokens = await getTokensFromCode(code)

    if (!tokens.refresh_token) {
      console.error('No refresh token received')
      return NextResponse.redirect(
        new URL('/admin/settings?error=no_refresh_token', request.url)
      )
    }

    // Test the connection by getting user profile
    const gmailClient = new GmailClient(tokens.refresh_token)
    const profile = await gmailClient.getProfile()

    if (!isAllowedGmailAccount(profile.email)) {
      console.warn(
        `[Gmail OAuth] Rejected account ${profile.email || 'unknown'} — expected ${getRequiredGmailAccount()}`,
      )
      return NextResponse.redirect(
        new URL('/admin/settings?error=wrong_account', request.url),
      )
    }

    // Store tokens in database (single-account pinned: clean up stale/other-account rows)
    // gmail_tokens ist RLS-gesperrt → service_role statt anon
    const supabase = createAdminClient()
    const normalizedEmail = (profile.email || getRequiredGmailAccount()).trim().toLowerCase()
    const tokenPayload = {
      email: normalizedEmail,
      access_token: tokens.access_token || '',
      refresh_token: tokens.refresh_token,
      token_expiry: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      updated_at: new Date().toISOString(),
    }

    const { data: existingRows } = await supabase
      .from('gmail_tokens')
      .select('id, email')
      .order('updated_at', { ascending: false })

    const matchingRow = (existingRows || []).find(
      (row) => (row.email || '').trim().toLowerCase() === normalizedEmail,
    ) ?? existingRows?.[0]

    let savedId: string | null = null
    if (matchingRow?.id) {
      const { error: dbError } = await supabase
        .from('gmail_tokens')
        .update(tokenPayload)
        .eq('id', matchingRow.id)

      if (dbError) {
        console.error('Error updating tokens:', dbError)
        return NextResponse.redirect(
          new URL('/admin/settings?error=db_error', request.url)
        )
      }
      savedId = matchingRow.id
    } else {
      const { data: inserted, error: dbError } = await supabase
        .from('gmail_tokens')
        .insert(tokenPayload)
        .select('id')
        .single()

      if (dbError) {
        console.error('Error inserting tokens:', dbError)
        return NextResponse.redirect(
          new URL('/admin/settings?error=db_error', request.url)
        )
      }
      savedId = inserted?.id ?? null
    }

    // Delete any leftover stale or non-allowed account rows so multi-row bypass is impossible
    const extraIds = (existingRows || [])
      .map((row) => row.id)
      .filter((id): id is string => Boolean(id) && id !== savedId)
    if (extraIds.length > 0) {
      await supabase.from('gmail_tokens').delete().in('id', extraIds)
    }

    // Success - redirect to settings page
    return NextResponse.redirect(
      new URL('/admin/settings?success=gmail_connected', request.url)
    )
  } catch (error) {
    console.error('Error in OAuth callback:', error)
    return NextResponse.redirect(
      new URL('/admin/settings?error=token_exchange_failed', request.url)
    )
  }
}
