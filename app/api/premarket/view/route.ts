import { NextRequest, NextResponse } from 'next/server'
import { fetchPremarketSyntheses } from '@/lib/premarket/client'
import { resolveAllowedPremarketQuery } from '@/lib/premarket/allowlist'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'

const globalPremarketLimiter = rateLimiters.premarketGlobal()

/**
 * GET /api/premarket/view
 *
 * Public endpoint to fetch a single premarket synthesis
 * Used by newsletter links and blog post dialogs
 * Rate-limited to prevent abuse
 *
 * Query parameters:
 * - search: Company name to search for
 * - isin: Exact ISIN filter
 */
export async function GET(request: NextRequest) {
  // Rate limit check - 30 requests per minute per IP + global budget (fail-closed)
  const clientIP = getClientIP(request)
  const rateLimiter = rateLimiters.standard()
  const rateLimitResult = await checkRateLimit(`premarket-view:${clientIP}`, rateLimiter ?? undefined, {
    failClosedOnError: true,
  })

  if (!rateLimitResult.success) {
    return rateLimitResponse(rateLimitResult)
  }

  const globalRl = await checkRateLimit('premarket:global', globalPremarketLimiter ?? undefined, {
    failClosedOnError: true,
  })
  if (!globalRl.success) {
    return rateLimitResponse(globalRl)
  }

  const { searchParams } = new URL(request.url)

  const search = searchParams.get('search') ?? undefined
  const isin = searchParams.get('isin') ?? undefined

  // Require at least one search parameter
  if (!search && !isin) {
    return NextResponse.json(
      { ok: false, error: 'Parameter "search" oder "isin" erforderlich' },
      { status: 400 }
    )
  }

  const allowedQuery = resolveAllowedPremarketQuery({ search, isin })
  if (!allowedQuery) {
    return NextResponse.json(
      { ok: false, error: 'Kein Premarket-Instrument gefunden' },
      { status: 404 }
    )
  }

  try {
    const result = await fetchPremarketSyntheses({
      search: allowedQuery.search,
      isin: allowedQuery.isin,
      limit: 1,
      withSynthesis: true,
    })

    if (!result.ok) {
      console.error('[api/premarket/view] Upstream error:', result.error)
      return NextResponse.json(
        { ok: false, error: 'Premarket-Daten konnten nicht geladen werden.' },
        { status: 502 }
      )
    }

    if (!result.data || result.data.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Kein Premarket-Instrument gefunden' },
        { status: 404 }
      )
    }

    // Return only the first item
    return NextResponse.json({
      ok: true,
      data: [result.data[0]],
    })
  } catch (error) {
    console.error('[api/premarket/view] Error:', error)
    return NextResponse.json(
      {
        ok: false,
        error: 'Premarket-Daten konnten nicht geladen werden.',
      },
      { status: 500 }
    )
  }
}
