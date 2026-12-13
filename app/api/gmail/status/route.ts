import { NextRequest, NextResponse } from 'next/server'
import { GmailClient } from '@/lib/gmail/client'
import { getRequiredGmailAccount, isAllowedGmailAccount } from '@/lib/gmail/oauth'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'

export async function GET(request: NextRequest) {
  // Verify admin is logged in
  const session = await getSession()

  if (!session) {
    return NextResponse.json(
      { error: 'Nicht autorisiert' },
      { status: 401 }
    )
  }

  const quick = new URL(request.url).searchParams.get('quick') === '1'
  const expectedEmail = getRequiredGmailAccount()

  try {
    // gmail_tokens ist RLS-gesperrt → service_role statt anon
    const supabase = createAdminClient()

    if (quick) {
      const { data: tokenData, error: tokenError } = await supabase
        .from('gmail_tokens')
        .select('email, updated_at, refresh_token')
        .limit(1)
        .maybeSingle()

      if (tokenError || !tokenData) {
        return NextResponse.json({
          connected: false,
          email: null,
          expectedEmail,
          updatedAt: null,
        })
      }

      const email = tokenData.email ?? null
      const allowed = isAllowedGmailAccount(email)
      return NextResponse.json({
        connected: Boolean(tokenData.refresh_token) && allowed,
        email,
        expectedEmail,
        ...(tokenData.refresh_token && !allowed
          ? { error: `Falsches Konto verbunden — bitte mit ${expectedEmail} verbinden` }
          : {}),
        updatedAt: tokenData.updated_at ?? null,
      })
    }

    // Get stored tokens (single-user setup, so we just get the first one)
    const { data: tokenData, error: tokenError } = await supabase
      .from('gmail_tokens')
      .select('*')
      .limit(1)
      .single()

    if (tokenError || !tokenData) {
      return NextResponse.json({
        connected: false,
        email: null,
        expectedEmail,
      })
    }

    if (tokenData.email && !isAllowedGmailAccount(tokenData.email)) {
      return NextResponse.json({
        connected: false,
        email: tokenData.email,
        expectedEmail,
        error: `Falsches Konto verbunden — bitte mit ${expectedEmail} verbinden`,
        updatedAt: tokenData.updated_at,
      })
    }

    // Test connection by getting profile
    try {
      const gmailClient = new GmailClient(tokenData.refresh_token)
      const profile = await gmailClient.getProfile()

      if (!isAllowedGmailAccount(profile.email)) {
        return NextResponse.json({
          connected: false,
          email: profile.email,
          expectedEmail,
          error: `Falsches Konto verbunden — bitte mit ${expectedEmail} verbinden`,
          updatedAt: tokenData.updated_at,
        })
      }

      return NextResponse.json({
        connected: true,
        email: profile.email,
        expectedEmail,
        messagesTotal: profile.messagesTotal,
        updatedAt: tokenData.updated_at,
      })
    } catch {
      // Token might be invalid
      return NextResponse.json({
        connected: false,
        email: tokenData.email,
        expectedEmail,
        error: 'Token expired or invalid',
        updatedAt: tokenData.updated_at,
      })
    }
  } catch (error) {
    console.error('Error checking Gmail status:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
