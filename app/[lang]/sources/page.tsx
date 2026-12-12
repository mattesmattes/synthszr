import Link from 'next/link'
import { ArrowLeft, Mail, ExternalLink } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase/admin'
import { getTranslations } from '@/lib/i18n/get-translations'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import type { LanguageCode } from '@/lib/types'
import type { Metadata } from 'next'

// ISR statt force-dynamic: kein cookies()-Zugriff, daher Prerender +
// Edge-Cache möglich. Inhalte ändern sich selten; Frische kommt über revalidate.
//
// Bewusst der Service-Role-Client statt des Anon-Clients (SEC-016):
// newsletter_sources bleibt für anon/authenticated über RLS komplett gesperrt,
// und diese öffentliche Seite selektiert ausschließlich kuratierte Felder
// (`id, name, url`) — interne Absender-E-Mail-Adressen verlassen den Server nicht.
export const revalidate = 3600

interface NewsletterSource {
  id: string
  name: string | null
  url: string | null
}

interface PageProps {
  params: Promise<{ lang: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang } = await params
  const isDe = lang === 'de'
  return generateLocalizedMetadata({
    title: isDe ? 'Quellen — Synthszr' : 'Sources — Synthszr',
    description: isDe
      ? 'Newsletter-Quellen für die tägliche Analyse'
      : 'Curated newsletter and tech sources powering Synthszr daily synthesis.',
    path: '/sources',
    locale: lang as LanguageCode,
  })
}

function parsePublicWebsiteUrl(raw: string | null): { href: string; hostname: string } | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return {
      href: parsed.toString(),
      hostname: parsed.hostname.replace(/^www\./, ''),
    }
  } catch {
    return null
  }
}

export default async function SourcesPage({ params }: PageProps) {
  const { lang } = await params
  const locale = lang as LanguageCode
  const supabase = createAdminClient()
  const t = await getTranslations(locale)

  // Fetch active, curated newsletter sources (never select or derive from sender emails)
  const { data: sources, error } = await supabase
    .from('newsletter_sources')
    .select('id, name, url')
    // Pflicht, nicht Komfort: der Service-Role-Client umgeht RLS, dieser
    // Filter ist die einzige Grenze zu deaktivierten Quellen.
    .eq('enabled', true)
    .order('name', { ascending: true })

  if (error) {
    console.error('[sources] Query error:', error)
  }

  // Only expose curated sources that carry an explicit public name (never leak
  // entries whose `name` column itself stores an email address).
  const sortedSources = ((sources || []) as NewsletterSource[])
    .filter(
      (s): s is NewsletterSource & { name: string } =>
        typeof s.name === 'string' && s.name.trim().length > 0 && !s.name.includes('@'),
    )
    .map((s) => ({
      id: s.id,
      displayName: s.name.trim(),
      website: parsePublicWebsiteUrl(s.url),
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'de'))

  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto max-w-3xl px-6 py-12 md:py-20">
        <Link
          href={`/${locale}`}
          className="mb-8 inline-flex items-center gap-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          {t['sources.back'] || t['companies.back'] || 'Zurück'}
        </Link>

        <div className="mb-12 border-b border-border pb-8">
          <h1 className="text-3xl font-bold tracking-tight">{t['sources.title'] || 'Newsletter-Quellen'}</h1>
          <p className="mt-2 text-muted-foreground">
            {(t['sources.description'] || '{count} Newsletter-Quellen für die tägliche Analyse').replace('{count}', String(sortedSources.length))}
          </p>
        </div>

        {sortedSources.length > 0 ? (
          <div className="rounded-lg border border-border bg-background overflow-hidden">
            <table className="w-full">
              <thead className="bg-muted/50">
                <tr className="border-b border-border">
                  <th className="text-left py-3 px-4 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {t['sources.name'] || 'Newsletter'}
                  </th>
                  <th className="text-right py-3 px-4 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {t['sources.link'] || 'Website'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedSources.map((source) => (
                  <tr key={source.id} className="hover:bg-muted/30 transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                          <Mail className="h-4 w-4 text-muted-foreground" />
                        </div>
                        <div>
                          <div className="font-medium text-sm">{source.displayName}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {source.website ? (
                        <a
                          href={source.website.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {source.website.hostname}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-20 text-center">
            <Mail className="mx-auto h-12 w-12 text-muted-foreground/50" />
            <p className="mt-4 text-muted-foreground">
              {t['sources.empty'] || 'Keine Newsletter-Quellen konfiguriert.'}
            </p>
          </div>
        )}
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto max-w-3xl px-6 py-8">
          <Link href={`/${locale}`} className="font-mono text-xs text-muted-foreground transition-colors hover:text-foreground">
            ← {t['sources.back_home'] || t['companies.back_home'] || 'Zurück zur Startseite'}
          </Link>
        </div>
      </footer>
    </div>
  )
}
