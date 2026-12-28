/**
 * Kanonische URL-Slugs für Synthszr-Aktienanalysen (`/[lang]/stocks/[slug-ticker]`).
 *
 * Warum Name + Ticker (`tencent-0700`, `nvidia-nvda`) statt nur Ticker (`0700`):
 * - Numerische asiatische Ticker wie `0700` (Tencent) oder `005930` (Samsung) sind
 *   in Suchergebnissen, Social-Shares und KI-Quellenlinks unlesbar.
 * - Der Ticker am Ende hält die Auflösung stabil und kollisionsfrei.
 * - Ist der normalisierte Firmenname identisch mit dem Ticker (`sap`, `bmw`, `meta`),
 *   bleibt der Slug ohne Doppelung (`sap` statt `sap-sap`).
 *
 * Reine Modul-Logik ohne DB-/Node-Abhängigkeiten, damit sie sowohl in
 * `middleware.ts` (Edge, echte 301-Redirects) als auch in `page.tsx`, `sitemap.ts`
 * und `inject-stock-links.ts` identisch läuft.
 */
import { COMPANY_TICKERS } from '@/lib/data/company-tickers'

export interface CanonicalStock {
  /** Erster (kanonischer) Firmenschlüssel aus COMPANY_TICKERS, z. B. "tencent" oder "google". */
  company: string
  /** Börsenkürzel in Großbuchstaben, z. B. "0700" oder "GOOGL". */
  symbol: string
  /** Börse, z. B. "HK" oder "US". */
  exchange: string
  /** Kanonisches URL-Segment, z. B. "tencent-0700", "nvidia-nvda", "sap". */
  canonicalSlug: string
}

export interface ResolvedStock extends CanonicalStock {
  /** True, wenn das übergebene URL-Segment exakt dem kanonischen Slug entspricht. */
  isCanonical: boolean
}

function slugifySegment(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Baut den kanonischen Slug aus Firmenschlüssel und Ticker.
 * Vermeidet Doppelungen wie `sap-sap` oder `bmw-bmw`.
 */
export function buildStockSlug(companyKey: string, symbol: string): string {
  const companySlug = slugifySegment(companyKey)
  const tickerSlug = slugifySegment(symbol)
  if (!companySlug || companySlug === tickerSlug) {
    return tickerSlug
  }
  return `${companySlug}-${tickerSlug}`
}

// Einmalig vorberechnete Lookup-Tabellen (erster Key in COMPANY_TICKERS gewinnt
// pro Symbol — identisch zur bisherigen companyForTicker-Regel).
const CANONICAL_BY_SYMBOL = new Map<string, CanonicalStock>()
const CANONICAL_BY_COMPANY = new Map<string, CanonicalStock>()
const CANONICAL_LIST: CanonicalStock[] = []

for (const [companyKey, info] of Object.entries(COMPANY_TICKERS)) {
  const upperSymbol = info.symbol.trim().toUpperCase()
  let canonical = CANONICAL_BY_SYMBOL.get(upperSymbol)
  if (!canonical) {
    canonical = {
      company: companyKey,
      symbol: upperSymbol,
      exchange: info.exchange,
      canonicalSlug: buildStockSlug(companyKey, upperSymbol),
    }
    CANONICAL_BY_SYMBOL.set(upperSymbol, canonical)
    CANONICAL_LIST.push(canonical)
  }
  CANONICAL_BY_COMPANY.set(companyKey.toLowerCase(), canonical)
  const sluggedKey = slugifySegment(companyKey)
  if (sluggedKey && !CANONICAL_BY_COMPANY.has(sluggedKey)) {
    CANONICAL_BY_COMPANY.set(sluggedKey, canonical)
  }
}

export function getAllCanonicalStocks(): CanonicalStock[] {
  return CANONICAL_LIST
}

export function getCanonicalStockBySymbol(symbol: string): CanonicalStock | null {
  return CANONICAL_BY_SYMBOL.get(symbol.trim().toUpperCase()) ?? null
}

// Verified historical company URLs. Only exact aliases can redirect. A vendor
// namespace or a similar name alone is not evidence of an equivalent page.
const COMPANY_ALIASES = new Map([
  ['pdd-holdings', 'pinduoduo'],
  ['pdd holdings', 'pinduoduo'],
  ['aws', 'amazon'],
  ['alibaba-cloud', 'alibaba'],
  ['arize-ai', 'arize ai'],
  ['augment-code', 'augment'],
  ['fireworks', 'fireworks ai'],
  ['higgsfield-ai', 'higgsfield'],
  ['inflection', 'inflection ai'],
  ['inflection-ai', 'inflection ai'],
  ['loveable', 'lovable'],
  ['safe-superintelligence-inc', 'safe superintelligence'],
  ['shield-ai', 'shield ai'],
  ['xaira-therapeutics', 'xaira therapeutics'],
])

export function getCanonicalCompanySlug(raw: string): string {
  const key = raw.trim().toLowerCase()
  return COMPANY_ALIASES.get(key) ?? key
}

export function getCanonicalStockByCompany(companyKey: string): CanonicalStock | null {
  const key = getCanonicalCompanySlug(companyKey)
  return (
    CANONICAL_BY_COMPANY.get(key) ??
    CANONICAL_BY_COMPANY.get(key.replace(/-/g, ' ')) ??
    CANONICAL_BY_COMPANY.get(slugifySegment(key)) ??
    null
  )
}

/**
 * Löst ein beliebiges `/stocks/[param]`-Segment auf:
 * - Alter reiner Ticker (`/stocks/0700`, `/stocks/NVDA`) → isCanonical: false → 301
 * - Kanonischer Slug (`/stocks/tencent-0700`, `/stocks/sap`) → isCanonical: true
 * - Veralteter/Alias-Slug (`/stocks/alphabet-googl`, `/stocks/TENCENT-0700`) → isCanonical: false → 301
 * - Reiner Firmenname (`/stocks/tencent`) → isCanonical: false → 301
 * - Unbekannt → null (404)
 */
export function resolveStockParam(rawParam: string): ResolvedStock | null {
  let decoded = rawParam
  try {
    decoded = decodeURIComponent(rawParam)
  } catch {
    // malformed percent encoding → roh weiterprüfen
  }
  const trimmed = decoded.trim()
  if (!trimmed) return null

  // 1. Direkter Ticker-Treffer (z. B. "0700", "NVDA", "sap")
  const directTicker = CANONICAL_BY_SYMBOL.get(trimmed.toUpperCase())
  if (directTicker) {
    return {
      ...directTicker,
      isCanonical: trimmed === directTicker.canonicalSlug,
    }
  }

  // 2. Suffix-Ticker nach letztem Bindestrich (z. B. "tencent-0700", "goldman-sachs-gs")
  const lastDash = trimmed.lastIndexOf('-')
  if (lastDash > 0 && lastDash < trimmed.length - 1) {
    const suffix = trimmed.slice(lastDash + 1)
    const bySuffix = CANONICAL_BY_SYMBOL.get(suffix.toUpperCase())
    if (bySuffix) {
      return {
        ...bySuffix,
        isCanonical: trimmed === bySuffix.canonicalSlug,
      }
    }
  }

  // 3. Reiner Firmenname ohne Ticker (z. B. "/stocks/tencent" → 301 auf "tencent-0700")
  const byCompany = getCanonicalStockByCompany(trimmed)
  if (byCompany) {
    return {
      ...byCompany,
      isCanonical: trimmed === byCompany.canonicalSlug,
    }
  }

  return null
}

/**
 * Gibt den kanonischen Pfad ohne Locale-Prefix zurück, z. B. `/stocks/tencent-0700`.
 */
export function getCanonicalStockPath(stock: CanonicalStock): string {
  return `/stocks/${stock.canonicalSlug}`
}

function companyPath(companySlug: string): string {
  const stock = getCanonicalStockByCompany(companySlug)
  if (stock) return getCanonicalStockPath(stock)
  return `/companies/${encodeURIComponent(getCanonicalCompanySlug(companySlug))}`
}

export function getCompanyHref(companySlug: string, locale: string): string {
  return `/${locale}${companyPath(companySlug)}`
}

/**
 * Öffentlich gehandelte Firmen und bekannte Alt-URLs in einem Schritt auf
 * das endgültige Ziel führen. Ohne Sprachpräfix wählt die Middleware die Sprache.
 */
export function getCompanyRedirectPath(pathnameOrPathWithoutLocale: string): string | null {
  const localeMatch = pathnameOrPathWithoutLocale.match(
    /^\/(de|en|fr|es|it|pt|nl|pl|cs|nds)(\/companies\/.+)$/,
  )
  const pathWithoutLocale = localeMatch ? localeMatch[2] : pathnameOrPathWithoutLocale
  const match = pathWithoutLocale.match(/^\/companies\/([^/]+)\/?$/)
  if (!match) return null
  let decoded = match[1]
  try {
    decoded = decodeURIComponent(match[1])
  } catch {
    // malformed encoding → unverändert prüfen
  }
  const key = decoded.trim().toLowerCase()
  const target = companyPath(key)
  if (target === `/companies/${encodeURIComponent(key)}`) return null
  if (!localeMatch) return target
  const sourceLocale = localeMatch[1]
  const targetLocale = sourceLocale === 'de' || sourceLocale === 'en' ? sourceLocale : 'en'
  return `/${targetLocale}${target}`
}

export function getCompanyToStockRedirectPath(path: string): string | null {
  const target = getCompanyRedirectPath(path)
  return target?.includes('/stocks/') ? target : null
}

/**
 * Prüft einen Pfad ohne Locale-Prefix (z. B. `/stocks/0700`) und liefert bei
 * Bedarf den kanonischen Pfad (`/stocks/tencent-0700`) für einen 301-Redirect.
 */
export function getStockRedirectPath(pathWithoutLocale: string): string | null {
  const match = pathWithoutLocale.match(/^\/stocks\/([^/]+)\/?$/)
  if (!match) return null
  const resolved = resolveStockParam(match[1])
  if (!resolved) return null
  const canonicalPath = getCanonicalStockPath(resolved)
  // Auch trailing slash normalisieren
  if (resolved.isCanonical && pathWithoutLocale === canonicalPath) {
    return null
  }
  return canonicalPath
}
