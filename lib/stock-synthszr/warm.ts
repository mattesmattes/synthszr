/**
 * Synthszr-Rating einer Firma sicherstellen: Cache-Treffer zurückgeben, sonst
 * frisch generieren, cachen und die Produktseiten revalidieren (2026-10-19).
 * Kern von POST /api/stock-synthszr, herausgezogen, weil der Artikel-Job die
 * Ratings jetzt serverseitig vorwärmt (Schritt „Assets“) — ein HTTP-Aufruf der
 * eigenen Route aus dem Cron lief in Redirects und 401 (s. scheduled-tasks).
 */
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchStockSynthszr } from '@/lib/stock-synthszr/fetch-synthesis'
import { translateStockSynthszrToDe } from '@/lib/stock-synthszr/translate-de'
import { resolveStockParam, getCanonicalStockPath, getCanonicalStockByCompany } from '@/lib/stock-synthszr/slug'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'
import { namespacesForCompany } from '@/lib/rankings/vendor-canonical'
import { STOCK_SYNTHSZR_CACHE_MS } from '@/lib/config/constants'
import { KNOWN_COMPANIES } from '@/lib/data/companies'

interface CacheRow {
  company: string
  currency: string
  data: StockSynthszrResult
  created_at: string
  expires_at: string
}

export interface EnsureStockSynthszrInput {
  company: string
  currency?: string
  price?: number | null
  force?: boolean
  /** Optional guard invoked only when cache misses require fresh LLM synthesis. Return false to abort with StockSynthszrBudgetError. */
  onBeforeGenerate?: () => Promise<boolean>
}

export class StockSynthszrBudgetError extends Error {
  constructor(message = 'Rate limit exceeded for stock synthesis generation') {
    super(message)
    this.name = 'StockSynthszrBudgetError'
  }
}

export const ALLOWED_STOCK_CURRENCIES = new Set(['EUR', 'USD', 'GBP', 'CHF'])

const KNOWN_COMPANY_BY_LOWER = new Map<string, string>(
  Object.entries(KNOWN_COMPANIES).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]),
)

/**
 * Canonicalizes ticker/alias variants (e.g. "Alphabet", "GOOGL", "google")
 * into a single cache key so callers cannot amplify cache slots.
 */
export function canonicalizeStockCompanyKey(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100)
  if (!cleaned) return ''
  const lower = cleaned.toLowerCase()
  const byCompany = getCanonicalStockByCompany(lower)
  if (byCompany) return byCompany.company.toLowerCase()
  const byParam = resolveStockParam(cleaned)
  if (byParam) return byParam.company.toLowerCase()
  const known = KNOWN_COMPANY_BY_LOWER.get(lower)
  if (known) {
    const knownCanonical = getCanonicalStockByCompany(known)
    return knownCanonical ? knownCanonical.company.toLowerCase() : known
  }
  return lower
}

const inFlightSyntheses = new Map<string, Promise<{ data: StockSynthszrResult & { created_at?: string }; cached: boolean }>>()

export function normalizeStockCurrency(raw?: string | null): string {
  const upper = (raw ?? 'EUR').trim().toUpperCase()
  return ALLOWED_STOCK_CURRENCIES.has(upper) ? upper : 'EUR'
}

export async function ensureStockSynthszr(input: EnsureStockSynthszrInput): Promise<{ data: StockSynthszrResult & { created_at?: string }; cached: boolean }> {
  const company = canonicalizeStockCompanyKey(input.company)
  const currency = normalizeStockCurrency(input.currency)
  const price = typeof input.price === 'number' && Number.isFinite(input.price) && input.price > 0 ? input.price : null
  const supabase = createAdminClient()

  if (!input.force) {
    const { data: cached } = await supabase
      .from('stock_synthszr_cache')
      .select('*')
      .ilike('company', company)
      .eq('currency', currency)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .single<CacheRow>()
    if (cached) {
      console.log(`[stock-synthszr] Cache hit for ${company}`)
      return { data: { ...cached.data, created_at: cached.created_at }, cached: true }
    }
  }

  const flightKey = `${company}:${currency}`
  const existingFlight = inFlightSyntheses.get(flightKey)
  if (existingFlight) {
    return existingFlight
  }

  const generationPromise = (async (): Promise<{ data: StockSynthszrResult & { created_at?: string }; cached: boolean }> => {
    if (input.onBeforeGenerate) {
      const allowed = await input.onBeforeGenerate()
      if (!allowed) {
        throw new StockSynthszrBudgetError()
      }
    }

    console.log(`[stock-synthszr] Generating synthesis for ${company}...`)
    const result = await fetchStockSynthszr({ company, currency, price, recencyDays: 90 })
    let dataDe: StockSynthszrResult | null = null
    try {
      dataDe = await translateStockSynthszrToDe(result)
    } catch (err) {
      console.warn('[stock-synthszr] DE translation skipped:', err instanceof Error ? err.message : err)
    }

    const now = new Date()
    const expiresAt = new Date(now.getTime() + STOCK_SYNTHSZR_CACHE_MS)
    const { error: insertError } = await supabase
      .from('stock_synthszr_cache')
      .upsert(
        {
          company: company.toLowerCase(),
          currency,
          data: result,
          ...(dataDe ? { data_de: dataDe } : {}),
          model: result.model,
          created_at: now.toISOString(),
          expires_at: expiresAt.toISOString(),
        },
        { onConflict: 'company,currency', ignoreDuplicates: false },
      )
    if (insertError) console.warn('[stock-synthszr] Cache insert failed:', insertError.message)
    else console.log(`[stock-synthszr] Cached result for ${company}`)

    // Frisch generiert → die Produktseiten und Stock-Seiten dieser Firma revalidieren,
    // damit die neue Analyse sofort erscheint (statt erst nach dem ISR-Fenster).
    try {
      const resolvedStock = resolveStockParam(company)
      if (resolvedStock) {
        const stockPath = getCanonicalStockPath(resolvedStock)
        revalidatePath(`/de${stockPath}`)
        revalidatePath(`/en${stockPath}`)
      }
      const namespaces = namespacesForCompany(company.toLowerCase())
      const { data: prods } = await supabase
        .from('products')
        .select('slug')
        .in('vendor_namespace', namespaces)
        .eq('visibility_status', 'visible')
      for (const p of prods ?? []) {
        revalidatePath(`/de/rankings/${p.slug}`)
        revalidatePath(`/en/rankings/${p.slug}`)
      }
    } catch (e) {
      console.warn('[stock-synthszr] revalidate failed:', e instanceof Error ? e.message : e)
    }

    const withTimestamp = result as StockSynthszrResult & { created_at?: string }
    withTimestamp.created_at = new Date().toISOString()
    return { data: withTimestamp, cached: false }
  })()

  inFlightSyntheses.set(flightKey, generationPromise)
  try {
    return await generationPromise
  } finally {
    inFlightSyntheses.delete(flightKey)
  }
}
