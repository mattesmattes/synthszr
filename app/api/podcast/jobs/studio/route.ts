import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import { STUDIO_OWNER } from '@/lib/podcast/studio-phases'

// At most one combined job can be active. It is always the most recent one.
// Never send the large segment lists on every poll. Fetch them once on success.
export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError
  const { data, error } = await createAdminClient().from('podcast_jobs')
    .select('id,status,studio_phase,progress,current_line,total_lines,error_message,script_request,source_locale,created_at,completed_at,host_voice_id,guest_voice_id')
    .eq('created_by', STUDIO_OWNER).eq('job_kind', 'script_audio')
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) return NextResponse.json({ error: 'Studio-Status nicht verfügbar' }, { status: 500 })
  return NextResponse.json({ job: data }, { headers: { 'Cache-Control': 'private, no-store' } })
}
