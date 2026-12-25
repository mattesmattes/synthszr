/**
 * Allowlist validation for public unauthenticated `/api/premarket/*` routes.
 * Prevents arbitrary cache-busting search terms from forwarding upstream with
 * `STOCKS_PREMARKET_API_KEY`.
 */

import { KNOWN_PREMARKET_COMPANIES } from '@/lib/data/companies'

const MAX_PREMARKET_SEARCH_LEN = 100
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/

const NORMALIZED_NAME_TO_SEARCH = new Map<string, string>()

for (const [displayName, apiSlug] of Object.entries(KNOWN_PREMARKET_COMPANIES)) {
  const cleanName = displayName.trim()
  const cleanSlug = apiSlug.trim()
  if (cleanName) {
    NORMALIZED_NAME_TO_SEARCH.set(cleanName.toLowerCase(), cleanName)
  }
  if (cleanSlug) {
    NORMALIZED_NAME_TO_SEARCH.set(cleanSlug.toLowerCase(), cleanName || cleanSlug)
  }
}

export function isValidIsin(raw: string): boolean {
  return ISIN_RE.test(raw.trim().toUpperCase())
}

export function resolveAllowedPremarketSearch(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim().slice(0, MAX_PREMARKET_SEARCH_LEN)
  if (!trimmed) return null
  return NORMALIZED_NAME_TO_SEARCH.get(trimmed.toLowerCase()) ?? null
}

export function resolveAllowedPremarketQuery(opts: {
  search?: string
  isin?: string
}): { search?: string; isin?: string } | null {
  const rawIsin = opts.isin?.trim().toUpperCase()
  const validIsin = rawIsin && isValidIsin(rawIsin) ? rawIsin : undefined
  const validSearch = resolveAllowedPremarketSearch(opts.search) ?? undefined

  if (!validIsin && !validSearch) return null
  return { search: validSearch, isin: validIsin }
}
