import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'
import { DEFAULT_COVER_ANIMATION_CONFIG } from '@/lib/types/cover-animation'

const HEX_COLOR_OR_EMPTY_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6}))?$/i

const CalligramConfigSchema = z.object({
  word: z.string().max(80),
  fontSize: z.number().finite().min(4).max(120),
  color: z.string().regex(HEX_COLOR_OR_EMPTY_RE, 'Invalid hex color'),
  width: z.number().int().min(64).max(2400),
  height: z.number().int().min(32).max(1200),
  shape: z.enum(['heart', 'circle', 'star', 'wave', 'spiral', 'custom_text', 'custom_image']),
  shapeText: z.string().max(80).optional(),
  shapeImageUrl: z
    .string()
    .max(500)
    .refine(
      (val) => {
        if (!val) return true
        if (val.startsWith('/') && !val.startsWith('//')) return true
        try {
          const u = new URL(val)
          return u.protocol === 'https:'
        } catch {
          return false
        }
      },
      'shapeImageUrl must be an https URL or relative path',
    )
    .optional(),
  holdDuration: z.number().finite().min(0.5).max(60),
  shadow: z.boolean(),
})

const CoverAnimationConfigSchema = z.object({
  mode: z.enum(['static_svg', 'calligram']),
  calligram: CalligramConfigSchema,
})

export async function GET() {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const supabase = createAdminClient()
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', 'cover_animation_config')
    .single()

  return NextResponse.json(data?.value || DEFAULT_COVER_ANIMATION_CONFIG)
}

export async function PUT(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const rawBody = await request.json()
    const parsed = CoverAnimationConfigSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid cover animation config', details: parsed.error.issues },
        { status: 400 },
      )
    }
    const config = parsed.data

    const supabase = createAdminClient()
    const { error } = await supabase
      .from('settings')
      .upsert({
        key: 'cover_animation_config',
        value: config,
      }, { onConflict: 'key' })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, config })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
