import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import { NextRequest, NextResponse } from 'next/server'

// Create a rate limiter only if Upstash is configured
let ratelimit: Ratelimit | null = null
let rateLimitWarningLogged = false

// Vercel's Upstash Marketplace integration provisions credentials under
// KV_REST_API_URL / KV_REST_API_TOKEN. Accept both the Vercel-provisioned names
// and the raw UPSTASH_* names so either setup works without config changes.
function getUpstashCreds(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return null
  return { url, token }
}

function getRateLimiter(): Ratelimit | null {
  if (ratelimit) return ratelimit

  const creds = getUpstashCreds()

  if (!creds) {
    if (!rateLimitWarningLogged) {
      rateLimitWarningLogged = true
      if (process.env.NODE_ENV === 'production') {
        console.warn('[RateLimit] Upstash Redis not configured — rate limiting disabled. Set KV_REST_API_URL + KV_REST_API_TOKEN (Vercel integration) or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN to enable.')
      } else {
        console.warn('[RateLimit] Rate limiting disabled in development')
      }
    }
    return null
  }

  ratelimit = new Ratelimit({
    redis: new Redis(creds),
    limiter: Ratelimit.slidingWindow(10, '1 m'), // 10 requests per minute
    analytics: true,
    prefix: 'synthszr',
  })

  return ratelimit
}

export interface RateLimitResult {
  success: boolean
  remaining: number
  reset: number
  limit: number
}

export interface RateLimitOptions {
  /** If true in production, fail closed when Upstash throws instead of allowing bypass */
  failClosedOnError?: boolean
  /** Bounded in-memory fallback limit when Upstash throws (used unless failClosedOnError triggers) */
  fallbackLimit?: number
  /** Bounded in-memory fallback window in ms (default: 60s) */
  fallbackWindowMs?: number
}

const MAX_FALLBACK_KEYS = 5000
const fallbackBuckets = new Map<string, { count: number; reset: number }>()

export function _resetFallbackRateLimitStore(): void {
  fallbackBuckets.clear()
}

function checkFallbackRateLimit(
  identifier: string,
  limit: number = 10,
  windowMs: number = 60_000,
): RateLimitResult {
  const now = Date.now()
  const existing = fallbackBuckets.get(identifier)
  if (!existing || existing.reset <= now) {
    if (!existing && fallbackBuckets.size >= MAX_FALLBACK_KEYS) {
      // Evict expired entries first, then oldest entry if still full
      for (const [k, v] of fallbackBuckets) {
        if (v.reset <= now) fallbackBuckets.delete(k)
        if (fallbackBuckets.size < MAX_FALLBACK_KEYS) break
      }
      if (fallbackBuckets.size >= MAX_FALLBACK_KEYS) {
        const oldestKey = fallbackBuckets.keys().next().value
        if (oldestKey !== undefined) fallbackBuckets.delete(oldestKey)
      }
    }
    const reset = now + windowMs
    fallbackBuckets.set(identifier, { count: 1, reset })
    return { success: true, remaining: Math.max(0, limit - 1), reset, limit }
  }

  existing.count += 1
  if (existing.count > limit) {
    return { success: false, remaining: 0, reset: existing.reset, limit }
  }
  return {
    success: true,
    remaining: Math.max(0, limit - existing.count),
    reset: existing.reset,
    limit,
  }
}

/**
 * Check rate limit for a request
 * @param identifier - Unique identifier (e.g., IP address, user ID)
 * @param customLimiter - Optional custom Upstash Ratelimit instance
 * @param options - Optional fail-closed / fallback configuration
 */
export async function checkRateLimit(
  identifier: string,
  customLimiter?: Ratelimit,
  options?: RateLimitOptions,
): Promise<RateLimitResult> {
  const limiter = customLimiter || getRateLimiter()

  if (!limiter) {
    // No Redis configured.
    // - Production: fail-CLOSED. Running without rate limits in production is
    //   a misconfiguration; forcing a 429 pushes ops to configure Upstash
    //   instead of silently allowing unlimited requests.
    // - Development: fail-OPEN so local dev doesn't require Redis.
    if (process.env.NODE_ENV === 'production') {
      return { success: false, remaining: 0, reset: Date.now() + 60000, limit: 0 }
    }
    return { success: true, remaining: 0, reset: Date.now() + 60000, limit: 0 }
  }

  try {
    const result = await limiter.limit(identifier)
    return {
      success: result.success,
      remaining: result.remaining,
      reset: result.reset,
      limit: result.limit,
    }
  } catch (error) {
    console.error('[rate-limit] Upstash error:', error)
    if (options?.failClosedOnError) {
      return { success: false, remaining: 0, reset: Date.now() + 60000, limit: 0 }
    }
    return checkFallbackRateLimit(
      identifier,
      options?.fallbackLimit ?? 10,
      options?.fallbackWindowMs ?? 60_000,
    )
  }
}

/**
 * Get client IP from request headers.
 * Precedence:
 * 1. `x-vercel-forwarded-for` (set authoritatively by Vercel Edge from client socket)
 * 2. `x-real-ip` (single trusted edge peer header)
 * 3. `x-forwarded-for` rightmost non-empty hop (resists leftmost header spoofing)
 */
export function getClientIPFromHeaders(headerSource: Pick<Headers, 'get'>): string {
  const vercelForwarded = headerSource.get('x-vercel-forwarded-for')
  if (vercelForwarded) {
    const first = vercelForwarded.split(',')[0]?.trim()
    if (first) return first
  }

  const realIP = headerSource.get('x-real-ip')?.trim()
  if (realIP) {
    return realIP
  }

  const forwarded = headerSource.get('x-forwarded-for')
  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (hops.length > 0) {
      return hops[hops.length - 1]
    }
  }

  return 'anonymous'
}

export function getClientIP(request: NextRequest): string {
  return getClientIPFromHeaders(request.headers)
}

/**
 * Create a rate-limited response
 */
export function rateLimitResponse(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    {
      error: 'Too many requests',
      retryAfter: Math.ceil((result.reset - Date.now()) / 1000),
    },
    {
      status: 429,
      headers: {
        'X-RateLimit-Limit': result.limit.toString(),
        'X-RateLimit-Remaining': result.remaining.toString(),
        'X-RateLimit-Reset': result.reset.toString(),
        'Retry-After': Math.ceil((result.reset - Date.now()) / 1000).toString(),
      },
    }
  )
}

/**
 * Rate limiter presets for different endpoints
 */
export const rateLimiters = {
  // Newsletter: 10 requests per hour (anti-spam for subscription endpoints)
  newsletter: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(10, '1 h'),
      prefix: 'synthszr:newsletter',
    })
  },

  // Strict: 5 requests per minute (for expensive operations like image generation)
  strict: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(5, '1 m'),
      prefix: 'synthszr:strict',
    })
  },

  // Standard: 30 requests per minute
  standard: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(30, '1 m'),
      prefix: 'synthszr:standard',
    })
  },

  // Relaxed: 100 requests per minute (for public read endpoints)
  relaxed: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(100, '1 m'),
      prefix: 'synthszr:relaxed',
    })
  },

  // Admin: 60 requests per minute (for authenticated admin endpoints)
  // Prevents abuse even with valid session (e.g., compromised credentials)
  admin: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(60, '1 m'),
      prefix: 'synthszr:admin',
    })
  },

  // Agenten-Takes (Spec 2026-10-25): Registrierung 5 je Stunde und IP.
  agentRegister: () => {
    const creds = getUpstashCreds()
    if (!creds) return null
    return new Ratelimit({ redis: new Redis(creds), limiter: Ratelimit.slidingWindow(5, '1 h'), prefix: 'synthszr:agent-register' })
  },
  // Neue Agenten (erste 7 Tage): 1 Take je Minute. Schluessel je Agent, nicht je IP.
  agentNew: () => {
    const creds = getUpstashCreds()
    if (!creds) return null
    return new Ratelimit({ redis: new Redis(creds), limiter: Ratelimit.slidingWindow(1, '1 m'), prefix: 'synthszr:agent-new' })
  },
  // Etablierte Agenten: 3 je Minute (Spec sagt 1 je 20 s — Upstash kennt keine 20-s-Fenster).
  agentEstablished: () => {
    const creds = getUpstashCreds()
    if (!creds) return null
    return new Ratelimit({ redis: new Redis(creds), limiter: Ratelimit.slidingWindow(3, '1 m'), prefix: 'synthszr:agent-est' })
  },

  // Admin write: 20 requests per minute (for admin write operations)
  // More restrictive for state-changing operations
  adminWrite: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(20, '1 m'),
      prefix: 'synthszr:admin-write',
    })
  },

  // Per-recipient cooldown for referral magic-link emails: 1 request per 10 minutes
  referralRecipientCooldown: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.fixedWindow(1, '10 m'),
      prefix: 'synthszr:referral-recipient-cd',
    })
  },

  // Atomic per-recipient cooldown for comment verification emails: 1 request per 10 minutes
  commentVerifyCooldown: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.fixedWindow(1, '10 m'),
      prefix: 'synthszr:comment-verify-cd',
    })
  },

  // Global AI search budget: caps unauthenticated Gemini embedding + Haiku rerank invocations
  searchAiGlobal: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(60, '1 m'),
      prefix: 'synthszr:search-ai-global',
    })
  },

  // Global unauthenticated stock-synthszr generation cap on cache misses
  stockSynthszrGlobal: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(15, '1 h'),
      prefix: 'synthszr:stock-synthszr-global',
    })
  },

  // Global unauthenticated premarket proxy cap to protect STOCKS_PREMARKET_API_KEY quota
  premarketGlobal: () => {
    const creds = getUpstashCreds()
    if (!creds) return null

    return new Ratelimit({
      redis: new Redis(creds),
      limiter: Ratelimit.slidingWindow(120, '1 m'),
      prefix: 'synthszr:premarket-global',
    })
  },
}
