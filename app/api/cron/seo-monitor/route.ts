import { NextRequest, NextResponse } from 'next/server'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { runMonitor } from '@/lib/seo/monitor/sync'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  if (!verifyCronAuth(request).authorized) return new NextResponse(null, { status: 401 })
  try {
    const status = await runMonitor()
    return NextResponse.json({ status }, { status: status === 'error' ? 502 : 200 })
  } catch {
    return NextResponse.json({ status: 'failed' }, { status: 500 })
  }
}
