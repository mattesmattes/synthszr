/**
 * Origin Header Validation
 *
 * Simpler CSRF protection for public endpoints.
 * Verifies that requests come from our own domain by checking
 * Origin and Referer headers.
 *
 * This is effective against CSRF because:
 * - Browsers always send Origin header for cross-origin POST requests
 * - Attackers cannot spoof Origin headers from JavaScript
 */

import { NextRequest, NextResponse } from 'next/server'
import { SITE_URL } from '@/lib/seo/site'

function addOriginWithWwwVariants(origins: string[], rawUrl: string | undefined) {
  if (!rawUrl) return
  try {
    const baseOrigin = new URL(rawUrl).origin
    if (!origins.includes(baseOrigin)) origins.push(baseOrigin)
    if (baseOrigin.startsWith('https://') && !baseOrigin.includes('www.')) {
      const wwwVariant = baseOrigin.replace('https://', 'https://www.')
      if (!origins.includes(wwwVariant)) origins.push(wwwVariant)
    }
    if (baseOrigin.startsWith('https://www.')) {
      const apexVariant = baseOrigin.replace('https://www.', 'https://')
      if (!origins.includes(apexVariant)) origins.push(apexVariant)
    }
  } catch {
    // Ignore malformed env URL
  }
}

function safeOriginFromUrl(raw: string | null): string | null {
  if (!raw) return null
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
}

/**
 * Get allowed origins from environment
 */
function getAllowedOrigins(): string[] {
  const origins: string[] = []

  // Canonical site URL (plus apex/www variant)
  addOriginWithWwwVariants(origins, SITE_URL)

  // Production domain (from env)
  addOriginWithWwwVariants(origins, process.env.NEXT_PUBLIC_BASE_URL)
  addOriginWithWwwVariants(origins, process.env.NEXT_PUBLIC_APP_URL)

  // Vercel preview deployments
  if (process.env.VERCEL_URL) {
    origins.push(`https://${process.env.VERCEL_URL}`)
  }

  // Vercel production URL
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    addOriginWithWwwVariants(origins, `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
  }

  // Explicit Vercel app domain
  origins.push('https://synthszr.vercel.app')

  // Development
  if (process.env.NODE_ENV === 'development') {
    origins.push('http://localhost:3000')
    origins.push('http://127.0.0.1:3000')
  }

  return origins
}

/**
 * Check if request origin is allowed
 */
export function verifyOrigin(request: NextRequest): { valid: boolean; origin: string | null } {
  const origin = safeOriginFromUrl(request.headers.get('origin'))
  const referer = request.headers.get('referer')

  // For same-origin requests, Origin might be null
  // In that case, check Referer safely without throwing on malformed URLs
  const requestOrigin = origin || safeOriginFromUrl(referer)

  if (!requestOrigin) {
    // No origin info - could be same-origin or curl/Postman
    // Be strict: require origin for POST requests
    return { valid: false, origin: null }
  }

  const allowedOrigins = getAllowedOrigins()

  // Check if origin is in allowed list (exact match only - no wildcards)
  // Vercel preview URLs are added explicitly via VERCEL_URL env var
  const isAllowed = allowedOrigins.some(allowed => requestOrigin === allowed)

  return { valid: isAllowed, origin: requestOrigin }
}

/**
 * Middleware helper for origin validation
 * Returns error response if origin is invalid, null if valid
 */
export function requireValidOrigin(request: NextRequest): NextResponse | null {
  // Skip for safe methods
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    return null
  }

  const { valid, origin } = verifyOrigin(request)

  if (!valid) {
    console.warn(`[OriginCheck] Blocked request from origin: ${origin || 'unknown'}`)
    return NextResponse.json(
      { error: 'Invalid request origin' },
      { status: 403 }
    )
  }

  return null
}
