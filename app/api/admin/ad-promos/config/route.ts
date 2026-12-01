import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { parseJsonBody } from '@/lib/validation/request'
import type { AdPromoConfig } from '@/lib/ad-promos/types'

export const runtime = 'nodejs'

const DEFAULT: AdPromoConfig = { mode: 'rotate', constantId: null }

const PutAdPromoConfigSchema = z.object({
  mode: z.enum(['rotate', 'constant', 'off']),
  constantId: z.string().nullable().optional(),
})

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const supabase = createAdminClient()
  const { data } = await supabase.from('settings').select('value').eq('key', 'ad_promo_config').maybeSingle()
  return NextResponse.json({ config: (data?.value as AdPromoConfig) ?? DEFAULT })
}

export async function PUT(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const parsed = await parseJsonBody(request, PutAdPromoConfigSchema)
  if (!parsed.ok) return parsed.response

  const { mode, constantId } = parsed.data
  const config: AdPromoConfig = {
    mode,
    constantId: mode === 'constant' ? (constantId ?? null) : null,
  }

  const supabase = createAdminClient()
  const { error } = await supabase
    .from('settings')
    .upsert({ key: 'ad_promo_config', value: config }, { onConflict: 'key' })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ config })
}
