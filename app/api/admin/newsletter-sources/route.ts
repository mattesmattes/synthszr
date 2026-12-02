import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { parseJsonBody } from '@/lib/validation/request'
import { isValidSenderEmail } from '@/lib/security/ingestion-allowlist'

// Serverseitige, authentifizierte CRUD für newsletter_sources — ersetzt den
// direkten Browser-anon-Zugriff (Security-Stufe 2: Tabelle ist RLS-gesperrt).

const SourceItemSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .refine(isValidSenderEmail, 'Ungültige Absender-E-Mail-Adresse'),
    name: z.string().nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .passthrough()

const PostNewsletterSourcesSchema = z.union([
  z.object({ sources: z.array(SourceItemSchema).min(1) }),
  SourceItemSchema,
])

const PatchNewsletterSourceSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
})

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('newsletter_sources')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ sources: data ?? [] })
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const parsed = await parseJsonBody(request, PostNewsletterSourcesSchema)
  if (!parsed.ok) return parsed.response
  const body = parsed.data
  const supabase = createAdminClient()

  // Batch-Import (Gmail-Scan): { sources: [...] }
  if ('sources' in body && Array.isArray(body.sources)) {
    const { error } = await supabase.from('newsletter_sources').insert(body.sources)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // Einzel-Insert (manuelles Hinzufügen): { email, name, enabled }
  const { error } = await supabase.from('newsletter_sources').insert(body)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function PATCH(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const parsed = await parseJsonBody(request, PatchNewsletterSourceSchema)
  if (!parsed.ok) return parsed.response
  const { id, enabled } = parsed.data

  const supabase = createAdminClient()
  const { error } = await supabase
    .from('newsletter_sources')
    .update({ enabled })
    .eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError
  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id erforderlich' }, { status: 400 })
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('newsletter_sources')
    .delete()
    .eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
