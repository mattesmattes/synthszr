import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { parseJsonBody } from '@/lib/validation/request'

const PostNewsletterSettingSchema = z
  .object({
    key: z.string().min(1),
    value: z.unknown(),
  })
  .refine((d) => d.value !== undefined, { message: 'value required', path: ['value'] })

// GET: Get newsletter settings
export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const { searchParams } = new URL(request.url)
  const key = searchParams.get('key')

  try {
    const supabase = createAdminClient()

    if (key) {
      // Get specific setting
      const { data, error } = await supabase
        .from('newsletter_settings')
        .select('*')
        .eq('key', key)
        .single()

      if (error) {
        return NextResponse.json({ error: 'Setting not found' }, { status: 404 })
      }

      return NextResponse.json({ setting: data })
    }

    // Get all settings
    const { data, error } = await supabase
      .from('newsletter_settings')
      .select('*')

    if (error) {
      console.error('Fetch settings error:', error)
      return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 })
    }

    return NextResponse.json({ settings: data })
  } catch (error) {
    console.error('Settings GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST: Update or create a setting
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const parsed = await parseJsonBody(request, PostNewsletterSettingSchema)
  if (!parsed.ok) return parsed.response

  try {
    const supabase = createAdminClient()
    const { key, value } = parsed.data

    // Upsert the setting
    const { data, error } = await supabase
      .from('newsletter_settings')
      .upsert(
        {
          key,
          value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      )
      .select()
      .single()

    if (error) {
      console.error('Upsert setting error:', error)
      return NextResponse.json({ error: 'Failed to save setting' }, { status: 500 })
    }

    return NextResponse.json({ success: true, setting: data })
  } catch (error) {
    console.error('Settings POST error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
