import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'
import { readJsonBody, BoundedBodyError } from '@/lib/security/bounded-body'
import { getCompanyTicker } from '@/lib/data/company-tickers'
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

interface RealTimeQuote {
  code: string
  timestamp?: number
  open?: number
  high?: number
  low?: number
  close?: number
  previousClose?: number
  change?: number
  change_p?: number
  currency?: string
}

export interface BatchQuoteResult {
  company: string
  displayName: string
  ticker: string | null
  changePercent: number | null
  direction: 'up' | 'down' | 'neutral' | null
  rating: 'BUY' | 'HOLD' | 'SELL' | null
}

/**
 * Fetch quote data from EODHD API for a single company
 */
async function fetchQuote(
  tickerInfo: { symbol: string; exchange: string },
  apiKey: string
): Promise<{ changePercent: number; direction: 'up' | 'down' | 'neutral' } | null> {
  try {
    const url = `https://eodhistoricaldata.com/api/real-time/${tickerInfo.symbol}.${tickerInfo.exchange}?api_token=${apiKey}&fmt=json`

    // Add timeout to prevent hanging on unresponsive API
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10000) // 10s timeout

    const response = await fetch(url, {
      signal: controller.signal,
      next: { revalidate: 300 }, // Cache for 5 minutes
    })

    clearTimeout(timeoutId)

    if (!response.ok) {
      console.error(`[batch-quotes] EODHD error for ${tickerInfo.symbol}: ${response.status}`)
      return null
    }

    const data: RealTimeQuote = await response.json()
    const changePercent = data.change_p ?? 0
    const direction = changePercent > 0.5 ? 'up' : changePercent < -0.5 ? 'down' : 'neutral'

    return { changePercent, direction }
  } catch (error) {
    console.error(`[batch-quotes] Quote fetch error for ${tickerInfo.symbol}:`, error)
    return null
  }
}

/**
 * Batch endpoint to get cached Stock-Synthszr ratings AND quote data for multiple companies
 * Combines rating (BUY/HOLD/SELL) with ticker symbol and percentage change
 */
export async function POST(request: NextRequest) {
  try {
    // Rate limit check - 30 requests per minute per IP
    const clientIP = getClientIP(request)
    const rateLimitResult = await checkRateLimit(`batch-quotes:${clientIP}`, standardLimiter ?? undefined)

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
      return NextResponse.json({ ok: true, quotes: [] })
    }

    // Limit to prevent abuse
    if (companies.length > MAX_BATCH_SIZE) {
      return NextResponse.json(
        { ok: false, error: `Maximal ${MAX_BATCH_SIZE} Unternehmen pro Anfrage` },
        { status: 400 }
      )
    }

    const supabase = createAdminClient()
    const apiKey = process.env.EODHD_API_KEY

    // Process all companies in parallel with error isolation
    const results = await Promise.all(
      companies.map(async (company: unknown): Promise<BatchQuoteResult | null> => {
        try {
          if (typeof company !== 'string') return null
          const trimmedCompany = company.trim().slice(0, 100)
          if (!trimmedCompany) return null

          // Look up ticker info using centralized helper
          const tickerInfo = getCompanyTicker(trimmedCompany)

          // Fetch rating from cache — return most recent entry regardless of expiry.
          // Stale ratings are better than none; cron refreshes them in the background.
          const { data: cached } = await supabase
            .from('stock_synthszr_cache')
            .select('company, data, created_at')
            .ilike('company', escapeLike(trimmedCompany))
            .in('currency', ['EUR', 'USD', 'GBP', 'CHF'])
            .order('created_at', { ascending: false })
            .limit(1)
            .single<CacheRow>()

          const rating = cached?.data?.final_recommendation?.rating ?? null

          // If no ticker mapping, return rating only
          if (!tickerInfo) {
            return {
              company: trimmedCompany,
              displayName: trimmedCompany,
              ticker: null,
              changePercent: null,
              direction: null,
              rating,
            }
          }

          // Fetch quote data if we have API key
          let quoteData: { changePercent: number; direction: 'up' | 'down' | 'neutral' } | null = null
          if (apiKey) {
            quoteData = await fetchQuote(tickerInfo, apiKey)
          }

          // Format display name (capitalize first letter)
          const displayName = trimmedCompany.charAt(0).toUpperCase() + trimmedCompany.slice(1)

          return {
            company: trimmedCompany,
            displayName,
            ticker: tickerInfo.symbol,
            changePercent: quoteData?.changePercent ?? null,
            direction: quoteData?.direction ?? null,
            rating,
          }
        } catch (error) {
          const companyName = typeof company === 'string' ? company : 'unknown'
          console.error(`[batch-quotes] Failed for ${companyName}:`, error)
          return null  // Graceful degradation
        }
      })
    )

    // Filter out nulls
    const validResults = results.filter((r): r is BatchQuoteResult => r !== null)

    return NextResponse.json({ ok: true, quotes: validResults })
  } catch (error) {
    console.error('[stock-synthszr/batch-quotes] failed', error)
    return NextResponse.json(
      { ok: false, error: 'Batch-Abfrage fehlgeschlagen' },
      { status: 500 }
    )
  }
}
