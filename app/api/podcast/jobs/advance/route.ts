import { NextRequest, NextResponse } from 'next/server'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { advanceStudioProduction } from '@/lib/podcast/studio-production'

export const maxDuration = 800

// Only advances an existing, explicit Studio request. No post lookup or creation.
export async function GET(request: NextRequest) {
  if (!verifyCronAuth(request).authorized) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }
  const result = await advanceStudioProduction()
  return NextResponse.json({ result })
}
