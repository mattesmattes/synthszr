import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/session'
import { getTTSSettings } from '@/lib/tts/openai-tts'
import { DEFAULT_SCRIPT_PROMPT_DE } from '@/lib/podcast/script-templates'
import { generateStudioScript, LOCALE_TO_TTS_LANG } from '@/lib/podcast/generate-studio-script'

export const maxDuration = 800

// Standalone Studio preview. The combined job uses the same editorial service.
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const body = await request.json().catch(() => null)
  if (body?.autoProduce) {
    return NextResponse.json({ error: 'Podcast bitte im Studio starten.' }, { status: 410 })
  }
  if (!body?.postId) return NextResponse.json({ error: 'postId is required' }, { status: 400 })
  return generateStudioScript(body)
}

/**
 * GET /api/podcast/generate-script
 * Get the default prompt template
 */
export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const settings = await getTTSSettings()

  return NextResponse.json({
    defaultPrompt: DEFAULT_SCRIPT_PROMPT_DE,
    defaultDuration: settings.podcast_duration_minutes,
    locales: Object.keys(LOCALE_TO_TTS_LANG),
    ttsMapping: LOCALE_TO_TTS_LANG,
  })
}
