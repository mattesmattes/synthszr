import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyBearerToken } from '@/lib/security/cron-auth'
import { checkRateLimit, getClientIP, rateLimiters, rateLimitResponse } from '@/lib/rate-limit'
import { canonicalizeExternalTechTerm } from '@/lib/glossary/external-tech-normalize'
import { enqueueExternalCandidates, generateCandidates, readCrawlState } from '@/lib/glossary/crawl'
import { normalizeSlugForDedup, slugify } from '@/lib/glossary/generate'
import { createOrGetJob } from '@/lib/glossary/jobs/service'

export const maxDuration = 180

function isAuthorized(request: NextRequest): boolean {
  const authHeader = request.headers.get('authorization')
  const syncSecret = process.env.SYNTHSZR_GLOSSARY_SYNC_SECRET
  const cronSecret = process.env.CRON_SECRET
  return (
    verifyBearerToken(authHeader, syncSecret) ||
    verifyBearerToken(authHeader, cronSecret)
  )
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rateResult = await checkRateLimit(
    `glossary-ext-enqueue:${getClientIP(request)}`,
    rateLimiters.standard() ?? undefined,
  )
  if (!rateResult.success) {
    return rateLimitResponse(rateResult)
  }

  const rawParam = request.nextUrl.searchParams.get('terms') || ''
  const terms = rawParam
    .split(',')
    .slice(0, 50)
    .map((s) => canonicalizeExternalTechTerm(s))
    .filter((s): s is string => Boolean(s))
    .slice(0, 20)

  if (terms.length === 0) {
    return NextResponse.json({ statuses: [] })
  }

  const supabase = createAdminClient()
  const [{ data: termRows }, state] = await Promise.all([
    supabase
      .from('glossary_terms')
      .select('slug, canonical_name, status')
      .in('slug', terms.map((t) => slugify(t))),
    readCrawlState(supabase),
  ])

  const rowByNorm = new Map<string, { slug: string; canonical_name: string; status: string }>()
  for (const r of termRows || []) {
    rowByNorm.set(normalizeSlugForDedup(r.slug as string), r as { slug: string; canonical_name: string; status: string })
  }
  const candidateNorms = new Set(
    Object.keys(state.candidates).map((name) => normalizeSlugForDedup(slugify(name)))
  )

  const statuses = terms.map((term) => {
    const slug = slugify(term)
    const norm = normalizeSlugForDedup(slug)
    const existing = rowByNorm.get(norm)
    if (existing) {
      return {
        term,
        slug: existing.slug,
        status: existing.status,
      }
    }
    return {
      term,
      slug,
      status: candidateNorms.has(norm) ? 'queued' : 'missing',
    }
  })

  return NextResponse.json({ statuses })
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rateResult = await checkRateLimit(
    `glossary-ext-enqueue:${getClientIP(request)}`,
    rateLimiters.standard() ?? undefined,
  )
  if (!rateResult.success) {
    return rateLimitResponse(rateResult)
  }

  let body: { terms?: unknown; generateOneNow?: unknown } = {}
  try {
    body = (await request.json()) as { terms?: unknown; generateOneNow?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!Array.isArray(body.terms) || body.terms.length === 0) {
    return NextResponse.json({ error: 'terms array required' }, { status: 400 })
  }

  const supabase = createAdminClient()
  const enqueued = await enqueueExternalCandidates(supabase, body.terms, 1000)

  let jobId: string | null = null
  let jobStatus: string | null = null
  let generatedNow: Array<{ name: string; slug: string }> = []

  if (enqueued.queued.length > 0) {
    if (body.generateOneNow === true) {
      try {
        const preferredSlugs = enqueued.queued.map((q) => q.slug)
        const gen = await generateCandidates(supabase, 1, preferredSlugs)
        generatedNow = gen.generated.map((g) => ({ name: g.name, slug: g.slug }))
        if (generatedNow.length > 0) {
          revalidatePath('/de/glossary')
          revalidatePath('/en/glossary')
          revalidatePath('/api/glossary/extension-index')
        }
      } catch (err) {
        console.error('[api/glossary/enqueue-external] Immediate generation failed:', err)
      }
    }

    try {
      const job = await createOrGetJob(supabase, 'generate')
      jobId = job.id
      jobStatus = job.status
    } catch (err) {
      console.error('[api/glossary/enqueue-external] createOrGetJob failed:', err)
    }
  }

  return NextResponse.json({
    ok: true,
    queued: enqueued.queued,
    alreadyExisting: enqueued.alreadyExisting,
    excluded: enqueued.excluded,
    generatedNow,
    jobId,
    jobStatus,
  })
}
