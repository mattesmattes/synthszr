import { NextRequest, NextResponse } from 'next/server'
import { executeSearch } from '@/lib/search/execute-search'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'

const searchLimiter = rateLimiters.standard()

export async function GET(request: NextRequest) {
  const clientIP = getClientIP(request)
  const rateLimitResult = await checkRateLimit(`search:${clientIP}`, searchLimiter ?? undefined)
  if (!rateLimitResult.success) {
    return rateLimitResponse(rateLimitResult)
  }

  const { searchParams } = new URL(request.url)
  const query = searchParams.get('q') || ''
  const locale = searchParams.get('locale') || 'de'
  const full = searchParams.get('full') === '1'

  const data = await executeSearch({ query, locale, full })

  if (query.trim().length < 2) {
    return NextResponse.json(data)
  }

  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
  })
}
