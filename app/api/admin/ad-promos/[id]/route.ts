import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { parseJsonBody } from '@/lib/validation/request'

export const runtime = 'nodejs'

const PatchAdPromoSchema = z.object({
  name: z.string().optional(),
  layout: z.enum(['grid', 'single']).optional(),
  image_left_url: z.string().nullable().optional(),
  image_left_bg: z.string().optional(),
  image_left_blend: z.string().optional(),
  image_right_url: z.string().nullable().optional(),
  image_right_bg: z.string().optional(),
  image_right_blend: z.string().optional(),
  text_bg: z.string().optional(),
  text_color: z.string().optional(),
  eyebrow: z.string().nullable().optional(),
  title: z.string().optional(),
  body: z.string().optional(),
  cta_label: z.string().optional(),
  link_url: z.string().optional(),
  active: z.boolean().optional(),
  translations: z.record(z.string(), z.unknown()).optional(),
  sort_order: z.number().int().optional(),
})

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const { id } = await params
  const parsed = await parseJsonBody(request, PatchAdPromoSchema)
  if (!parsed.ok) return parsed.response

  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: 'Keine Felder zum Aktualisieren' }, { status: 400 })
  }

  const update: Record<string, unknown> = {
    ...parsed.data,
    updated_at: new Date().toISOString(),
  }

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('ad_promos')
    .update(update)
    .eq('id', id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ promo: data })
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const { id } = await params
  const supabase = createAdminClient()
  const { error } = await supabase.from('ad_promos').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
