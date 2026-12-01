import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'
import { readJsonBody, BoundedBodyError } from '@/lib/security/bounded-body'
import { MAX_BATCH_SIZE } from '@/lib/constants/thresholds'

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

// Standard rate limiter for read operations (30 requests per minute per IP)
const standardLimiter = rateLimiters.standard()

interface CacheRow {
  company: string
  currency: string
  data: StockSynthszrResult
  created_at: string
}

export interface StockRatingResult {
  company: string
  rating: 'BUY' | 'HOLD' | 'SELL' | null
  cached: boolean
  keyTakeaways?: string[]
  rationale?: string
}

/**
 * Batch endpoint to get cached Stock-Synthszr ratings for multiple companies
 * Returns only the final_recommendation.rating for each company
 */
export async function POST(request: NextRequest) {
  try {
    // Rate limit check - 30 requests per minute per IP for read operations
    const clientIP = getClientIP(request)
    const rateLimitResult = await checkRateLimit(`batch-ratings:${clientIP}`, standardLimiter ?? undefined)

    if (!rateLimitResult.success) {
      return rateLimitResponse(rateLimitResult)
    }

    let payload: Record<string, unknown>
    try {
      payload = (await readJsonBody(request, 16 * 1024)) as Record<string, unknown>
    } catch (err) {
      if (err instanceof BoundedBodyError && err.code === 'BODY_TOO_LARGE') {
        return NextResponse.json(
          { ok: false, error: 'Request Body zu groß' },
          { status: 413 }
        )
      }
      return NextResponse.json(
        { ok: false, error: 'Ungültiges JSON im Request Body' },
        { status: 400 }
      )
    }

    const companies = Array.isArray(payload?.companies) ? payload.companies : []

    if (companies.length === 0) {
      return NextResponse.json({ ok: true, ratings: [] })
    }

    // Limit to prevent abuse
    if (companies.length > MAX_BATCH_SIZE) {
      return NextResponse.json(
        { ok: false, error: `Maximal ${MAX_BATCH_SIZE} Unternehmen pro Anfrage` },
        { status: 400 }
      )
    }

    const supabase = createAdminClient()
    const results: StockRatingResult[] = []

    // Query cache for each company (any currency - rating is the same)
    for (const company of companies) {
      if (typeof company !== 'string') continue
      const trimmedCompany = company.trim().slice(0, 100)
      if (!trimmedCompany) continue

      // Return most recent entry regardless of expiry — stale ratings are better than none.
      // The cron job (refreshExpiringStockRatings) keeps entries fresh in the background.
      const { data: cached } = await supabase
        .from('stock_synthszr_cache')
        .select('company, data, created_at')
        .ilike('company', escapeLike(trimmedCompany))
        .in('currency', ['EUR', 'USD', 'GBP', 'CHF'])
        .order('created_at', { ascending: false })
        .limit(1)
        .single<CacheRow>()

      if (cached?.data?.final_recommendation?.rating) {
        results.push({
          company: trimmedCompany,
          rating: cached.data.final_recommendation.rating,
          cached: true,
          keyTakeaways: cached.data.key_takeaways?.slice(0, 3),
          rationale: cached.data.final_recommendation.rationale,
        })
      } else {
        results.push({
          company: trimmedCompany,
          rating: null,
          cached: false,
        })
      }
    }

    return NextResponse.json({ ok: true, ratings: results })
  } catch (error) {
    console.error('[stock-synthszr/batch-ratings] failed', error)
    return NextResponse.json(
      { ok: false, error: 'Batch-Abfrage fehlgeschlagen' },
      { status: 500 }
    )
  }
}
