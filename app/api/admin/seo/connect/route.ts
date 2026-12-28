import { NextRequest, NextResponse } from 'next/server'
import { getAdminOAuth2Client } from '@/lib/auth/google'
import { requireAdmin } from '@/lib/auth/session'
import { OWNER, STATE_COOKIE } from '@/lib/seo/monitor/access'
import { READ_SCOPE } from '@/lib/seo/monitor/google'

export async function GET(request: NextRequest) {
  const denied = await requireAdmin(request)
  if (denied) return denied
  const state = 'seo_' + crypto.randomUUID()
  const url = getAdminOAuth2Client().generateAuthUrl({
    access_type: 'offline',
    scope: [READ_SCOPE, 'https://www.googleapis.com/auth/userinfo.email'],
    login_hint: OWNER, prompt: 'consent', state,
  })
  const response = NextResponse.redirect(url)
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    maxAge: 600, path: '/api/auth/google/callback',
  })
  return response
}
