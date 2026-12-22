import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { recordPodcastJob } from '@/lib/podcast/record-job'

export const maxDuration = 800

// Manual audio from an existing script. Combined jobs are owned by the runner.
export async function POST(request: NextRequest) {
  // Nur Admin (einziger Aufrufer: Podcast-Studio /admin/audio). Verhindert, dass
  // Fremde den teuren 800s-Worker triggern oder Jobstatus manipulieren.
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (typeof body?.jobId !== 'string' || !body.jobId.trim()) {
    return NextResponse.json({ error: 'Studio-Auftrag fehlt' }, { status: 400 })
  }
  return recordPodcastJob(body.jobId, 'manual')
}
