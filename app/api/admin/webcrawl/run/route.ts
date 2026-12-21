import { NextRequest, NextResponse } from 'next/server'
import { isAdminRequest } from '@/lib/auth/session'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { runWebcrawlWatchlist } from '@/lib/webcrawl/crawler'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function POST(request: NextRequest) {
  const authorized = (await isAdminRequest(request)) || verifyCronAuth(request).authorized
  if (!authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      sourceId?: string
      dryRun?: boolean
      maxAgeHours?: number
      targetDate?: string
    }

    const report = await runWebcrawlWatchlist({
      sourceId: typeof body.sourceId === 'string' && body.sourceId.trim() ? body.sourceId.trim() : undefined,
      dryRun: body.dryRun === true,
      maxAgeHours:
        typeof body.maxAgeHours === 'number' && Number.isFinite(body.maxAgeHours)
          ? Math.max(6, Math.min(336, body.maxAgeHours))
          : 72,
      targetDate: typeof body.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate)
        ? body.targetDate
        : undefined,
    })

    return NextResponse.json({ ok: true, report })
  } catch (err) {
    console.error('[WebCrawl v2] Run error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'WebCrawl-Lauf fehlgeschlagen' },
      { status: 500 },
    )
  }
}
