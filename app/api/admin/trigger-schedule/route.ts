import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { SITE_URL } from '@/lib/seo/site'

export const runtime = 'nodejs'
export const maxDuration = 300 // 5 minutes max

export async function POST() {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  // Use canonical server origin instead of trusting the request Host header
  const baseUrl = process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : SITE_URL

  try {
    const response = await fetch(`${baseUrl}/api/cron/scheduled-tasks?runAll=true&force=true`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${process.env.CRON_SECRET}`,
      },
    })

    const data = await response.json()

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: data.error || 'Cron endpoint failed' },
        { status: response.status }
      )
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('Error triggering scheduled tasks:', error)
    return NextResponse.json(
      { success: false, error: 'Failed to trigger scheduled tasks' },
      { status: 500 }
    )
  }
}
