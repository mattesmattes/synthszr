import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import { createLeitartikelDraft, readVariantPostIds } from '@/lib/leitartikel/create-draft'

export const runtime = 'nodejs'
export const maxDuration = 300

/**
 * GET /api/admin/leitartikel-mattes
 * Liefert alle Post-IDs, die über die Leitartikel-Mattes-Pipeline erzeugt wurden.
 */
export async function GET() {
  const session = await getSession()
  if (!session?.isAdmin) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const supabase = createAdminClient()
  const postIds = await readVariantPostIds(supabase, 'mattes')
  return NextResponse.json({ postIds })
}

/**
 * POST /api/admin/leitartikel-mattes
 *
 * Body: { postId: string, source?: 'ai' | 'manual', model?: string }
 *
 * Erzeugt aus einem bestehenden Blogpost einen NEUEN Entwurf (status='draft')
 * in mattes-schreibe (sarkastischer, zynischer, analytisch scharfer Tages-Essay).
 * Der Originalpost bleibt unangetastet; Cover-Bilder und alle Artikel-Thumbnails
 * werden auf den neuen Entwurf kopiert.
 */
export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session?.isAdmin) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  const body = await request.json().catch(() => ({}))
  const { postId, source = 'ai', model } = body as {
    postId?: string
    source?: 'ai' | 'manual'
    model?: string
  }

  if (!postId || typeof postId !== 'string') {
    return NextResponse.json({ error: 'postId erforderlich' }, { status: 400 })
  }

  const result = await createLeitartikelDraft({
    postId,
    source,
    model,
    variant: 'mattes',
  })
  return NextResponse.json(result.body, { status: result.status })
}
