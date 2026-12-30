import { NextResponse } from 'next/server'
import type { NextRequest, NextFetchEvent } from 'next/server'
import { verifySession } from '@/lib/auth/session-store'
import { createClient } from '@supabase/supabase-js'
import { PUBLIC_LOCALES } from '@/lib/i18n/config'
import { wantsMarkdown } from '@/lib/seo/markdown-negotiation'
import { getStockRedirectPath, getCompanyRedirectPath } from '@/lib/stock-synthszr/slug'
import { isUmamiProxyPath, umamiProxyHeaders } from '@/lib/analytics/umami-proxy'

const SESSION_COOKIE_NAME = 'synthszr_session'
const LOCALE_COOKIE_NAME = 'synthszr_locale'

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Edge-safe constant-time Bearer token comparison (no Node crypto dependency).
 */
function verifyBearerTokenEdge(authHeader: string | null, expected: string | undefined): boolean {
  if (!authHeader || !expected) return false
  const prefix = 'Bearer '
  if (!authHeader.startsWith(prefix)) return false
  const provided = authHeader.slice(prefix.length)
  const enc = new TextEncoder()
  const a = enc.encode(provided)
  const b = enc.encode(expected)
  const len = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  }
  return diff === 0
}

/**
 * Validates Origin/Referer and Sec-Fetch-Site headers on state-changing
 * cookie-authenticated admin and podcast API requests against CSRF.
 */
function isValidAdminOrigin(request: NextRequest, requireOriginHeader: boolean = false): boolean {
  const secFetchSite = request.headers.get('sec-fetch-site')?.toLowerCase()
  if (secFetchSite === 'cross-site') return false

  const origin = request.headers.get('origin')
  const referer = request.headers.get('referer')
  const candidate = origin || referer
  if (!candidate) return !requireOriginHeader

  try {
    const candidateOrigin = new URL(candidate).origin
    if (candidateOrigin === request.nextUrl.origin) return true
    const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL
    if (configured && candidateOrigin === new URL(configured).origin) return true
    const baseConfigured = process.env.NEXT_PUBLIC_BASE_URL
    if (baseConfigured && candidateOrigin === new URL(baseConfigured).origin) return true
  } catch {
    return false
  }
  return false
}

// All potentially supported locales
const ALL_LOCALES = ['de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'cs', 'nds'] as const
type LocaleType = (typeof ALL_LOCALES)[number]

const DEFAULT_LOCALE: LocaleType = 'de'

// Routes that require authentication
const protectedRoutes = ['/admin', '/api/admin', '/docs']

// Routes that should redirect to admin if already logged in
const authRoutes = ['/login']

// Routes that should NOT have locale prefix (static, api, admin, etc.)
const NON_LOCALIZED_PREFIXES = ['/api', '/admin', '/login', '/_next', '/favicon', '/docs', '/newsletter', '/wrapped', '/u']

// Aktive Sprachen: nie den Request blockieren. Start-Wert = PUBLIC_LOCALES
// (Code-Wahrheit, identisch zu Sitemap/hreflang); DB-Refresh läuft im
// Hintergrund via event.waitUntil. Stale-Werte sind hier völlig ok —
// Sprachaktivierungen passieren quasi nie.
let activeLanguagesCache: Set<string> = new Set(PUBLIC_LOCALES)
let cacheTimestamp = 0
const CACHE_TTL = 60 * 60 * 1000 // 1h

/**
 * Session verification goes through the shared store (SEC-015) instead of a
 * second JWT implementation living here. The previous local copy also fell
 * back to ADMIN_PASSWORD as a signing key when JWT_SECRET was absent, which
 * made the login password itself sufficient to forge a session cookie.
 *
 * This costs one indexed lookup per /admin request - only on protected and
 * auth routes, never on public traffic - and buys immediate revocation.
 */
async function verifyToken(token: string): Promise<boolean> {
  try {
    return (await verifySession(token)) !== null
  } catch (error) {
    // Fail closed: an unreachable database must not authenticate anyone.
    console.error('[Middleware] Session verification failed:', error)
    return false
  }
}

/**
 * Refreshes active languages from database in the background.
 * Never throws — stale cache is kept on any failure.
 */
async function refreshActiveLanguages(): Promise<void> {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    if (!supabaseUrl || !supabaseKey) {
      return
    }

    const supabase = createClient(supabaseUrl, supabaseKey)

    const { data, error } = await supabase
      .from('languages')
      .select('code')
      .eq('is_active', true)

    if (error || !data) {
      console.error('Error fetching active languages:', error)
      return
    }

    activeLanguagesCache = new Set(data.map(l => l.code))
    cacheTimestamp = Date.now()
  } catch (error) {
    console.error('Error in refreshActiveLanguages:', error)
  }
}

/**
 * Extract locale from pathname
 */
function getLocaleFromPathname(pathname: string): LocaleType | null {
  const segments = pathname.split('/')
  const potentialLocale = segments[1]

  if (ALL_LOCALES.includes(potentialLocale as LocaleType)) {
    return potentialLocale as LocaleType
  }

  return null
}

// Plattdeutsch-speaking regions for NDS locale detection
// Ostfriesland is in Niedersachsen (NI), Nordfriesland is in Schleswig-Holstein (SH)
const OSTFRIESLAND_CITIES = new Set([
  'Aurich', 'Emden', 'Leer', 'Norden', 'Wittmund', 'Borkum', 'Norderney',
  'Juist', 'Baltrum', 'Langeoog', 'Spiekeroog', 'Wangerooge', 'Esens',
  'Weener', 'Rhauderfehn', 'Moormerland', 'Großefehn', 'Ihlow', 'Krummhörn',
  'Georgsheil', 'Upgant-Schott', 'Südbrookmerland', 'Wiesmoor',
])
const NORDFRIESLAND_CITIES = new Set([
  'Husum', 'Niebüll', 'Tönning', 'Wyk auf Föhr', 'List auf Sylt', 'Westerland',
  'Sylt', 'Föhr', 'Amrum', 'Pellworm', 'Helgoland', 'Bredstedt', 'Garding',
  'Friedrichstadt', 'St. Peter-Ording', 'Sankt Peter-Ording', 'Leck', 'Süderlügum',
])

// Explicit country → locale mapping. Anything not listed defaults to DE.
// Only active locales: de, en, cs, nds
const COUNTRY_LOCALE_MAP: Record<string, LocaleType> = {
  // English-speaking
  GB: 'en',
  US: 'en',
  // Czech Republic
  CZ: 'cs',
}

/**
 * Detect locale from Vercel geo headers.
 * Default behavior: DE for any country not explicitly mapped.
 * EN is only returned for US/UK visitors. CS only for CZ. NDS for
 * Plattdeutsch-speaking regions (Ostfriesland + Nordfriesland).
 */
function detectLocaleFromGeo(request: NextRequest, activeLanguages: Set<string>): LocaleType | null {
  const country = request.headers.get('x-vercel-ip-country') || ''
  const region = request.headers.get('x-vercel-ip-country-region') || ''
  const rawCity = request.headers.get('x-vercel-ip-city') || ''
  const city = decodeURIComponent(rawCity)

  let detected: LocaleType

  if (country === 'DE') {
    // Plattdeutsch regions: Ostfriesland (NI) + Nordfriesland (SH)
    if (region === 'NI' && OSTFRIESLAND_CITIES.has(city)) {
      detected = 'nds'
    } else if (region === 'SH' && NORDFRIESLAND_CITIES.has(city)) {
      detected = 'nds'
    } else {
      detected = 'de'
    }
  } else {
    // Explicit map → fall back to DE for everything else
    detected = COUNTRY_LOCALE_MAP[country] ?? 'de'
  }

  // Only return if the locale is active in the DB
  if (activeLanguages.has(detected)) return detected
  return DEFAULT_LOCALE
}

/**
 * Bereiche, die redaktionell ausschließlich auf DE und EN existieren.
 * Aufrufe mit anderem Locale-Prefix (cs, nds, fr, es, it, pt, nl, pl) werden
 * per 301 direkt auf /en/<section>... gelenkt, damit Such-Traffic auf dem
 * englischen Ziel-Cluster landet statt auf Thin-Fallback-URLs.
 */
export function getUntranslatedLocaleRedirectPath(pathname: string): string | null {
  const match = pathname.match(
    /^\/(cs|nds|fr)\/(rankings|glossary|stocks|companies)(\/.*)?$/,
  )
  if (!match) return null
  const [, , section, rest = ''] = match
  return `/en/${section}${rest}`
}

/**
 * Check if path should be localized
 */
function shouldLocalize(pathname: string): boolean {
  // Exclude static file requests (catches anything the matcher regex missed)
  if (/\.(?:png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|css|js|json|xml|txt|mp3|mp4|wav|ogg|webm|m4a)$/i.test(pathname)) {
    return false
  }
  return !NON_LOCALIZED_PREFIXES.some(prefix => pathname.startsWith(prefix))
}

export async function middleware(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl

  // Umami-Proxy: ohne Cookies und ohne volle Adresse im Referer weiterreichen
  // (Begründung in lib/analytics/umami-proxy.ts). Den Weg zu Umami legen die
  // Rewrites in next.config.mjs.
  if (isUmamiProxyPath(pathname)) {
    return NextResponse.next({ request: { headers: umamiProxyHeaders(request.headers) } })
  }

  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value

  // ========================================
  // AUTH HANDLING (admin routes + API routes)
  // ========================================
  const isProtectedRoute = protectedRoutes.some(route => pathname.startsWith(route))
  const isAuthRoute = authRoutes.some(route => pathname.startsWith(route))

  if (isProtectedRoute || isAuthRoute) {
    const isAuthenticated = sessionToken ? await verifyToken(sessionToken) : false

    if (isProtectedRoute && !isAuthenticated) {
      // Allow cron-authenticated API requests to pass through to route handler
      if (pathname.startsWith('/api/')) {
        const authHeader = request.headers.get('authorization')
        const cronSecret = process.env.CRON_SECRET
        // Nur CRON_SECRET (Bearer) als Cron-Auth für den geschützten
        // /api/admin-Namespace akzeptieren. Der zuvor ebenfalls akzeptierte
        // `x-vercel-cron`-Header ist von außen spoofbar und laut Vercel keine
        // sichere Auth-Methode — er erlaubte einen Bypass sämtlicher
        // /api/admin-Routen. Vercel-Crons senden automatisch den Bearer-Token
        // (CRON_SECRET ist gesetzt); der einzige interne /api/admin-Cron-Call
        // (scheduled-tasks → newsletter-send) nutzt ebenfalls Bearer.
        const isCronAuth = verifyBearerTokenEdge(authHeader, cronSecret)
        if (isCronAuth) return NextResponse.next()
        return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
      }
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }

    // Defense-in-depth CSRF check for cookie-authenticated state-changing /api/admin/* calls
    if (
      isProtectedRoute &&
      isAuthenticated &&
      pathname.startsWith('/api/admin') &&
      STATE_CHANGING_METHODS.has(request.method) &&
      !isValidAdminOrigin(request, false)
    ) {
      return NextResponse.json({ error: 'Forbidden: invalid origin' }, { status: 403 })
    }

    if (isAuthRoute && isAuthenticated) {
      return NextResponse.redirect(new URL('/admin', request.url))
    }

    return NextResponse.next()
  }

  // CSRF/Origin protection for cookie-authenticated state-changing /api/podcast/* requests
  // (leaves public GET /api/podcast/[postId] and CRON_SECRET GET /api/podcast/jobs/advance untouched)
  if (
    pathname.startsWith('/api/podcast') &&
    STATE_CHANGING_METHODS.has(request.method) &&
    Boolean(sessionToken) &&
    !isValidAdminOrigin(request, true)
  ) {
    return NextResponse.json({ error: 'Forbidden: invalid origin' }, { status: 403 })
  }

  // ========================================
  // i18n HANDLING (public routes)
  // ========================================
  if (!shouldLocalize(pathname)) {
    return NextResponse.next()
  }

  if (Date.now() - cacheTimestamp > CACHE_TTL) {
    event.waitUntil(refreshActiveLanguages())
  }
  const activeLanguages = activeLanguagesCache
  const urlLocale = getLocaleFromPathname(pathname)

  // Case 1: URL has a locale prefix
  if (urlLocale) {
    const pathWithoutLocale = pathname.slice(`/${urlLocale}`.length) || '/'
    const canonicalStockPath = getStockRedirectPath(pathWithoutLocale)

    // Check if locale is active FIRST so inactive locales (es/it/pt/nl/pl)
    // still redirect directly to /{DEFAULT_LOCALE} in a single 301 hop.
    // This fully translated static guide is available in all supported locales,
    // even when that locale's daily news edition is not active.
    const isAgentGuide = pathname === `/${urlLocale}/agents`
    if (!activeLanguages.has(urlLocale) && !isAgentGuide) {
      const inactiveTarget =
        canonicalStockPath ??
        getCompanyRedirectPath(pathWithoutLocale) ??
        (pathWithoutLocale === '/' ? '' : pathWithoutLocale)
      const redirectUrl = new URL(`/${DEFAULT_LOCALE}${inactiveTarget}`, request.url)
      // Preserve query parameters (e.g., ?stock=Nvidia from newsletter links)
      redirectUrl.search = request.nextUrl.search
      const redirectRes = NextResponse.redirect(redirectUrl, 301)
      if (request.nextUrl.searchParams.has('token') || request.nextUrl.searchParams.has('ct')) {
        redirectRes.headers.set('Cache-Control', 'private, no-store')
      }
      return redirectRes
    }

    const companyRedirectFull = getCompanyRedirectPath(pathname)
    if (companyRedirectFull) {
      const redirectUrl = new URL(companyRedirectFull, request.url)
      redirectUrl.search = request.nextUrl.search
      const redirectRes = NextResponse.redirect(redirectUrl, 301)
      if (request.nextUrl.searchParams.has('token') || request.nextUrl.searchParams.has('ct')) {
        redirectRes.headers.set('Cache-Control', 'private, no-store')
      }
      return redirectRes
    }

    const untranslatedLocalePath = getUntranslatedLocaleRedirectPath(pathname)
    if (untranslatedLocalePath) {
      const target =
        canonicalStockPath && /^\/en\/stocks(\/|$)/.test(untranslatedLocalePath)
          ? `/en${canonicalStockPath}`
          : untranslatedLocalePath
      const redirectUrl = new URL(target, request.url)
      redirectUrl.search = request.nextUrl.search
      const redirectRes = NextResponse.redirect(redirectUrl, 301)
      if (request.nextUrl.searchParams.has('token') || request.nextUrl.searchParams.has('ct')) {
        redirectRes.headers.set('Cache-Control', 'private, no-store')
      }
      return redirectRes
    }

    // 301-Redirect von alten/nicht-kanonischen Stock-URLs (z. B. /en/stocks/0700)
    // auf die kanonische SEO-URL (/en/stocks/tencent-0700).
    if (canonicalStockPath) {
      const redirectUrl = new URL(`/${urlLocale}${canonicalStockPath}`, request.url)
      redirectUrl.search = request.nextUrl.search
      const redirectRes = NextResponse.redirect(redirectUrl, 301)
      if (request.nextUrl.searchParams.has('token') || request.nextUrl.searchParams.has('ct')) {
        redirectRes.headers.set('Cache-Control', 'private, no-store')
      }
      return redirectRes
    }

    // Content-Negotiation für Agenten (is-agentic-Scan 2026-09-16): ein
    // `Accept: text/markdown`-Request auf derselben URL bekommt Markdown
    // statt HTML, über einen Rewrite auf den Route-Handler unter
    // /api/markdown — die HTML-Seiten selbst bleiben unangetastet. `Vary:
    // Accept` verhindert, dass ein Edge/Proxy-Cache die falsche Fassung an
    // den jeweils anderen Client-Typ ausliefert.
    if (wantsMarkdown(request.headers.get('accept'))) {
      const rest = pathname.slice(`/${urlLocale}`.length).replace(/^\/+/, '')
      const rewriteUrl = new URL(`/api/markdown/${urlLocale}${rest ? `/${rest}` : ''}`, request.url)
      const response = NextResponse.rewrite(rewriteUrl)
      response.headers.set('x-locale', urlLocale)
      response.headers.set('Vary', 'Accept')
      return response
    }

    // Locale is active - continue with locale header.
    // Set a cacheable public Cache-Control so Vercel's edge + Google can cache
    // the rendered HTML for 60s (SWR 5min). Without this, the Supabase server
    // client's cookie reads cause Next to emit `private, no-store` — which
    // Google reads as "personalized, don't index".
    const response = NextResponse.next()
    response.headers.set('x-locale', urlLocale)
    response.headers.set('Content-Language', urlLocale)
    const pathAfterLocale = pathname.slice(urlLocale.length + 1) || '/'
    const isPrivateOrTokenRoute =
      pathAfterLocale === '/referral' ||
      pathAfterLocale.startsWith('/referral/') ||
      pathAfterLocale === '/newsletter' ||
      pathAfterLocale.startsWith('/newsletter/') ||
      request.nextUrl.searchParams.has('token') ||
      request.nextUrl.searchParams.has('ct')
    response.headers.set(
      'cache-control',
      isPrivateOrTokenRoute
        ? 'private, no-store'
        : 'public, s-maxage=60, stale-while-revalidate=300'
    )
    response.headers.set('Vary', 'Accept')
    return response
  }

  // Case 2: URL has no locale prefix - redirect to preferred locale
  // Priority: cookie > geo detection > default
  const cookieLocale = request.cookies.get(LOCALE_COOKIE_NAME)?.value as LocaleType | undefined
  const geoLocale = !cookieLocale ? detectLocaleFromGeo(request, activeLanguages) : null
  const preferredLocale =
    (cookieLocale && activeLanguages.has(cookieLocale) ? cookieLocale : null) ??
    geoLocale ??
    DEFAULT_LOCALE

  // Redirect to localized URL (307 temporary — destination depends on cookie locale).
  // Resolve old company and stock URLs before localizing to avoid a second hop.
  const canonicalPath = getStockRedirectPath(pathname) ?? getCompanyRedirectPath(pathname)
  const targetPath = canonicalPath ?? (pathname === '/' ? '' : pathname)
  const locale = canonicalPath && preferredLocale !== 'de' ? 'en' : preferredLocale
  const localizedUrl = new URL(`/${locale}${targetPath}`, request.url)
  // Preserve query parameters (e.g., ?stock=Nvidia from newsletter links)
  localizedUrl.search = request.nextUrl.search
  const response = NextResponse.redirect(localizedUrl, 307)
  response.headers.set('x-locale', locale)
  return response
}

export const config = {
  matcher: [
    // Match all paths except static files and common file extensions
    '/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|apple-touch-icon.*|google.*\\.html|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|woff|woff2|ttf|eot|css|js|json|xml|txt|mp3|mp4|wav|ogg|webm|m4a|md)$).*)',
    // Der Umami-Proxy gehört trotz der Endung .js dazu: Die Middleware nimmt
    // ihm Cookies und Referer ab (lib/analytics/umami-proxy.ts). Matcher
    // unterscheiden Groß- und Kleinschreibung, die Rewrites zu Umami nicht;
    // /U/script.js ginge sonst mit Cookies durch.
    '/u/:path*',
    '/U/:path*',
  ],
}
