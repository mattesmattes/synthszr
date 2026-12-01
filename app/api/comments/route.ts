import { NextRequest, NextResponse, after } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { readJsonBody, BoundedBodyError } from '@/lib/security/bounded-body'
import { checkRateLimit, getClientIP, rateLimitResponse, rateLimiters } from '@/lib/rate-limit'
import { requireValidOrigin } from '@/lib/security/origin-check'
import { openReaderSession, sealReaderSession, READER_COOKIE_NAME, READER_SESSION_TTL_SECONDS } from '@/lib/comments/reader-session'
import {
  listPublishedComments,
  postExists,
  resolveCommentToken,
  submitUnverifiedComment,
  submitVerifiedComment,
  type PostSource,
} from '@/lib/comments/service'
import { getResend, FROM_EMAIL, BASE_URL } from '@/lib/resend/client'
import { PUBLIC_LOCALES } from '@/lib/i18n/config'

/**
 * „Eure Takes": öffentlicher Kommentar-Endpunkt.
 *
 * Schutz-Reihenfolge nach dem Hausmuster (track/event + newsletter/subscribe):
 * Origin-Check → Rate-Limit → readJsonBody 8KB → Zod strict — erst dann DB.
 * Kommentare sind der zweite öffentlich beschreibbare Pfad des Projekts;
 * hier gilt die volle Kette inkl. CSRF-Schutz.
 */
const MAX_BODY_BYTES = 8 * 1024

// strict-Preset (5/min): ein Mensch schreibt keine sechs Kommentare pro Minute,
// ein Bot schon.
const limiter = rateLimiters.strict()

const commentSchema = z.object({
  postSource: z.enum(['posts', 'generated_posts']),
  postId: z.guid(),
  body: z.string().min(1).max(4000),
  displayName: z.string().min(1).max(80),
  sectionAnchor: z.string().max(200).nullable().optional(),
  sectionHeadline: z.string().max(200).nullable().optional(),
  // Web-Flow ohne Cookie: Abo-Adresse für den Magic-Link.
  email: z.string().email().max(320).optional(),
  // Newsletter-Flow: Token aus dem ?ct=-Link.
  commentToken: z.string().max(200).optional(),
  // Honeypot: unsichtbares Feld. Menschen lassen es leer, Bots füllen es.
  website: z.string().max(200).optional(),
}).strict()

export async function POST(request: NextRequest) {
  const originError = requireValidOrigin(request)
  if (originError) return originError

  const ip = getClientIP(request)
  const rateLimit = await checkRateLimit(`comments:${ip}`, limiter ?? undefined)
  if (!rateLimit.success) return rateLimitResponse(rateLimit)

  let rawBody: unknown
  try {
    rawBody = await readJsonBody(request, MAX_BODY_BYTES)
  } catch (err) {
    if (err instanceof BoundedBodyError && err.code === 'BODY_TOO_LARGE') {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
    }
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = commentSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Ungültige Eingabe' }, { status: 400 })
  }
  const data = parsed.data

  // Honeypot gefüllt → Bot. Bewusst 200 mit Erfolgs-Form: ein Bot, der einen
  // Fehler sieht, passt sein Skript an; einer, der Erfolg sieht, zieht weiter.
  if (data.website && data.website.trim() !== '') {
    return NextResponse.json({ status: 'pending' })
  }

  const supabase = createAdminClient()
  if (!(await postExists(supabase, data.postSource as PostSource, data.postId))) {
    return NextResponse.json({ error: 'Artikel nicht gefunden' }, { status: 404 })
  }

  const input = {
    postSource: data.postSource as PostSource,
    postId: data.postId,
    body: data.body.trim(),
    displayName: data.displayName.trim(),
    sectionAnchor: data.sectionAnchor ?? null,
    sectionHeadline: data.sectionHeadline ?? null,
  }

  try {
    // Identität, in Prioritätsreihenfolge: Reader-Cookie → Newsletter-Token.
    const cookieValue = request.cookies.get(READER_COOKIE_NAME)?.value
    let subscriberId = cookieValue ? openReaderSession(cookieValue)?.subscriberId ?? null : null
    let refreshCookie = false
    let clearStaleCookie = false

    if (subscriberId && typeof supabase?.from === 'function') {
      const { data: activeSub } = await supabase
        .from('subscribers')
        .select('status')
        .eq('id', subscriberId)
        .maybeSingle()
      if (!activeSub || activeSub.status !== 'active') {
        subscriberId = null
        clearStaleCookie = true
      }
    }

    if (!subscriberId && data.commentToken) {
      subscriberId = await resolveCommentToken(data.commentToken)
      // Token war gültig → Cookie setzen (auf 7 Tage begrenzt analog zur ?ct=-TTL),
      // damit der nächste Kommentar ohne Token-Parameter funktioniert.
      refreshCookie = subscriberId !== null
    }

    if (subscriberId) {
      const { status } = await submitVerifiedComment(supabase, subscriberId, input)
      const res = NextResponse.json({ status })
      if (refreshCookie) {
        const commentCookieTtl = Math.min(READER_SESSION_TTL_SECONDS, 7 * 24 * 60 * 60)
        res.cookies.set(READER_COOKIE_NAME, sealReaderSession(subscriberId, new Date(Date.now() + commentCookieTtl * 1000)), {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          maxAge: commentCookieTtl,
          path: '/',
        })
      }
      return res
    }

    // Web-Flow: E-Mail nötig.
    if (!data.email) {
      const res = NextResponse.json({ error: 'email_required' }, { status: 401 })
      if (clearStaleCookie) res.cookies.delete(READER_COOKIE_NAME)
      return res
    }
    // ANTI-ENUMERATION mit gleichem TIMING: die gesamte „ist das ein Abonnent,
    // dann parken + mailen"-Arbeit läuft NACH der Antwort (after). Beide Fälle
    // — Abonnent und Unbekannt — kehren sofort mit derselben Antwort zurück; es
    // gibt keinen await-Pfad mehr, dessen Dauer den Abo-Status verriете
    // (Review-Befund 4). Der Mailversand ist ohnehin fire-and-forget.
    const email = data.email
    after(async () => {
      try {
        const { verifyMail } = await submitUnverifiedComment(supabase, email, input)
        if (!verifyMail) return
        const verifyUrl = `${BASE_URL}/api/comments/verify?token=${encodeURIComponent(verifyMail.rawToken)}`
        // Transparenz (Betreiber-Wunsch): die Mail zeigt den Take im Klartext
        // plus Artikel und Abschnitt, damit klar ist, WAS da veröffentlicht wird.
        // Alles HTML-escaped — es ist Nutzer-Eingabe in einer HTML-Mail.
        const esc = (s: string) => s
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
        const takeHtml = esc(input.body).replace(/\n/g, '<br>')
        const sectionLine = input.sectionHeadline
          ? `<p style="margin:0 0 4px;color:#666;font-size:13px">Zum Abschnitt: <em>${esc(input.sectionHeadline)}</em></p>`
          : ''
        await getResend().emails.send({
          from: FROM_EMAIL,
          to: email,
          subject: 'Deinen Take bestätigen',
          html: `<p>Du hast auf synthszr.com einen Take hinterlassen. Ein Klick bestätigt ihn und stellt ihn zur Veröffentlichung.</p>
<p style="margin:0 0 4px;color:#666;font-size:13px">Zum Artikel: <strong>${esc(verifyMail.articleTitle || '—')}</strong></p>
${sectionLine}
<blockquote style="border-left:3px solid #CCFF00;margin:12px 0;padding:8px 14px;color:#222;background:#fafafa">${takeHtml}</blockquote>
<p><a href="${verifyUrl}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Take bestätigen</a></p>
<p style="color:#666;font-size:13px">Der Link gilt 7 Tage. Danach kannst du 90 Tage lang ohne erneute Bestätigung kommentieren.<br>
Falls du das nicht warst, ignoriere diese Mail — ohne Bestätigung erscheint nichts.</p>`,
        })
      } catch (err) {
        console.error('[Comments] Hintergrund-Verifizierung fehlgeschlagen:', err)
      }
    })
    const res = NextResponse.json({ status: 'verify_sent' })
    if (clearStaleCookie) res.cookies.delete(READER_COOKIE_NAME)
    return res
  } catch (err) {
    console.error('[Comments] POST fehlgeschlagen:', err)
    return NextResponse.json({ error: 'Kommentar konnte nicht gespeichert werden' }, { status: 500 })
  }
}

/** Veröffentlichte Kommentare — Client-Auffrischung nach der Hydration.
 *  Dieselbe Auswahl wie das SSR, damit beide dasselbe zeigen. */
export async function GET(request: NextRequest) {
  // Rate-Limit trotz CDN-Cache: ein Cache-Buster-Query (?_=random) umginge den
  // Edge-Cache und träfe die DB direkt. Der Lesepfad soll nicht als
  // Last-Verstärker missbraucht werden können.
  const ip = getClientIP(request)
  const rl = await checkRateLimit(`comments-get:${ip}`, rateLimiters.relaxed() ?? undefined)
  if (!rl.success) return rateLimitResponse(rl)

  const { searchParams } = new URL(request.url)
  const source = searchParams.get('source')
  const postId = searchParams.get('postId')
  // Optionaler Abschnitts-Filter (Anzeige direkt unter dem jeweiligen Take).
  const sectionAnchor = searchParams.get('sectionAnchor')?.slice(0, 200) || undefined
  if ((source !== 'posts' && source !== 'generated_posts') || !postId || !z.guid().safeParse(postId).success) {
    return NextResponse.json({ error: 'Ungültige Parameter' }, { status: 400 })
  }
  // Sprachfassung der Seite (Agenten-Takes): nur bekannte Locales, sonst kein Filter.
  const langParam = searchParams.get('lang')
  const lang = langParam && (PUBLIC_LOCALES as string[]).includes(langParam) ? langParam : undefined
  const comments = await listPublishedComments(createAdminClient(), source, postId, 50, sectionAnchor, lang)
  return NextResponse.json(
    { comments },
    // Kurzer CDN-Cache: nimmt Lastspitzen, ohne die Frische spürbar zu kosten.
    { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } },
  )
}
