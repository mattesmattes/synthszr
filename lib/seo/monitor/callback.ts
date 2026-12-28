import { after, NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/lib/auth/session'
import { connectSearch, STATE_COOKIE } from './access'
import { runMonitor } from './sync'

export async function finishSearch(request: NextRequest, base: string, state: string) {
  const code = request.nextUrl.searchParams.get('code')
  let result = 'invalid'
  if (code && request.cookies.get(STATE_COOKIE)?.value === state && await isAdminRequest(request)) {
    try {
      result = await connectSearch(code)
      if (result === 'connected') after(async () => { await runMonitor(true) })
    } catch {
      result = 'failed'
    }
  }
  const response = NextResponse.redirect(new URL('/admin/seo?google=' + result, base))
  response.cookies.set(STATE_COOKIE, '', { maxAge: 0, path: '/api/auth/google/callback' })
  return response
}
