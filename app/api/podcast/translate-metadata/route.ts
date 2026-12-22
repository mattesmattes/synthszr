import { NextRequest, NextResponse } from 'next/server'
import { translateEpisodeMetadata } from '@/lib/podcast/episode-metadata'
import { getSession } from '@/lib/auth/session'

export const runtime = 'nodejs'

/**
 * POST /api/podcast/translate-metadata
 * Translates German blog post title + excerpt to English podcast-style metadata.
 *
 * Body: { title: string, excerpt: string, script?: string }
 * Returns: { title: string, subtitle: string, description: string }
 *          oder 502 { error } — nie still die deutschen Werte.
 *
 * PROD-BEFUND 2026-10-10: Kein Assistant-Prefill („{") mehr. claude-haiku-5-5
 * (seit 2026-10-08 für podcast_metadata_translation eingestellt) lehnt Prefill
 * mit 400 ab; der catch-Zweig gab dann still den deutschen Titel zurück, und die
 * Podigee-Export-Seite zeigte Titel und Show Notes auf Deutsch. Deshalb liest
 * extractJsonObject das JSON aus der freien Antwort, und ein Fehler wird als
 * 502 gemeldet, damit die Seite ihn sichtbar macht.
 */

export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session?.isAdmin) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = await request.json()
  const { title, excerpt, script } = body as { title: string; excerpt: string; script?: string }

  if (!title) {
    return NextResponse.json({ error: 'title is required' }, { status: 400 })
  }

  try {
    return NextResponse.json(await translateEpisodeMetadata({ title, excerpt, script }))
  } catch (error) {
    console.error('[Translate Metadata] Error:', error)
    const detail = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: `Englische Übersetzung fehlgeschlagen: ${detail}` }, { status: 502 })
  }
}
