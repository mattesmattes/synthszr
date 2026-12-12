import Link from "next/link"
import { createAnonClient } from "@/lib/supabase/admin"

// ISR statt force-dynamic: Anon-Client (kein cookies()) erlaubt Prerender +
// Edge-Cache. Inhalte ändern sich selten; Frische kommt über revalidate.
export const revalidate = 300
import { ArrowLeft } from "lucide-react"
import { getTranslations } from "@/lib/i18n/get-translations"
import { generateLocalizedMetadata } from "@/lib/i18n/metadata"
import { SITE_URL, safeJsonLd } from "@/lib/seo/site"
import { LOCALE_STRINGS } from "@/lib/i18n/config"
import type { LanguageCode } from "@/lib/types"
import type { Metadata } from "next"

interface CombinedPost {
  id: string
  title: string
  slug: string
  excerpt: string | null
  category: string
  created_at: string
}

interface PageProps {
  params: Promise<{ lang: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang } = await params
  const t = await getTranslations(lang as LanguageCode)

  return generateLocalizedMetadata({
    title: `${t['archive.title'] || 'Archiv'} — Synthszr`,
    description: t['archive.description'] || 'Alle Artikel chronologisch sortiert',
    path: '/archive',
    locale: lang as LanguageCode,
  })
}

export default async function ArchivePage({ params }: PageProps) {
  const { lang } = await params
  const locale = lang as LanguageCode
  const t = await getTranslations(locale)
  const supabase = createAnonClient()

  // Fetch manual posts (only shown on German edition — they have no translations)
  const { data: manualPosts } = locale === 'de'
    ? await supabase
        .from("posts")
        .select("id, title, slug, excerpt, category, created_at")
        .eq("published", true)
        .order("created_at", { ascending: false })
    : { data: [] as CombinedPost[] }

  // Fetch AI-generated posts that are published (paginated)
  const aiPosts: Array<{ id: string; title: string; slug: string | null; excerpt: string | null; category: string | null; created_at: string }> = []
  for (let from = 0; ; from += 1000) {
    const { data: batch } = await supabase
      .from("generated_posts")
      .select("id, title, slug, excerpt, category, created_at")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .range(from, from + 999)
    if (!batch?.length) break
    aiPosts.push(...batch)
    if (batch.length < 1000) break
  }

  // For non-German locales, map completed translations so titles, excerpts and
  // URLs strictly use localized slugs instead of leaking German slugs onto /en/archive.
  const translationMap = new Map<string, { title: string; slug: string; excerpt: string | null }>()
  if (locale !== 'de' && aiPosts.length > 0) {
    for (let from = 0; ; from += 1000) {
      const { data: trBatch } = await supabase
        .from("content_translations")
        .select("generated_post_id, title, slug, excerpt")
        .eq("language_code", locale)
        .eq("translation_status", "completed")
        .not("slug", "is", null)
        .range(from, from + 999)
      if (!trBatch?.length) break
      for (const tr of trBatch) {
        if (tr.generated_post_id && tr.slug) {
          translationMap.set(tr.generated_post_id, {
            title: tr.title,
            slug: tr.slug,
            excerpt: tr.excerpt,
          })
        }
      }
      if (trBatch.length < 1000) break
    }
  }

  const parsedAiPosts: CombinedPost[] = aiPosts.flatMap(post => {
    if (locale !== 'de') {
      const tr = translationMap.get(post.id)
      if (!tr) return []
      return [{
        id: post.id,
        title: tr.title || post.title,
        slug: tr.slug,
        excerpt: tr.excerpt ?? post.excerpt,
        category: post.category || 'AI & Tech',
        created_at: post.created_at,
      }]
    }
    return [{
      ...post,
      slug: post.slug || post.id,
      category: post.category || 'AI & Tech',
    }]
  })

  // Combine and sort all posts (newest first)
  const posts: CombinedPost[] = [
    ...(manualPosts || []),
    ...parsedAiPosts
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString(LOCALE_STRINGS[locale] ?? 'en-US', {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    })
  }

  // Group posts by year-month
  const groupedPosts = posts.reduce((acc, post) => {
    const date = new Date(post.created_at)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    const label = date.toLocaleDateString(LOCALE_STRINGS[locale] ?? 'en-US', { month: "long", year: "numeric" })

    if (!acc[key]) {
      acc[key] = { label, posts: [] }
    }
    acc[key].posts.push(post)
    return acc
  }, {} as Record<string, { label: string; posts: CombinedPost[] }>)

  const sortedGroups = Object.entries(groupedPosts).sort((a, b) => b[0].localeCompare(a[0]))

  const archiveLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${t['archive.title'] || 'Archiv'} — Synthszr`,
      url: `${SITE_URL}/${locale}/archive`,
      inLanguage: locale,
      isPartOf: { '@type': 'WebSite', name: 'Synthszr', url: `${SITE_URL}/${locale}` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${locale}` },
        { '@type': 'ListItem', position: 2, name: t['archive.title'] || 'Archiv' },
      ],
    },
  ]

  return (
    <div className="min-h-screen bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(archiveLd) }} />
      <main className="mx-auto max-w-3xl px-6 py-12 md:py-20">
        <Link
          href={`/${locale}`}
          className="mb-8 inline-flex items-center gap-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          {t['common.back'] || 'Zurück'}
        </Link>

        <div className="mb-12 border-b border-border pb-8">
          <h1 className="text-3xl font-bold tracking-tight">{t['archive.title'] || 'Archiv'}</h1>
          <p className="mt-2 text-muted-foreground">
            {t['archive.count']?.replace('{count}', String(posts.length)) || `Alle ${posts.length} Artikel chronologisch sortiert`}
          </p>
        </div>

        {sortedGroups.length > 0 ? (
          <div className="space-y-10">
            {sortedGroups.map(([key, { label, posts: groupPosts }]) => (
              <section key={key}>
                <h2 className="mb-4 font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {label}
                </h2>
                <div className="space-y-3 border-l-2 border-border pl-4">
                  {groupPosts.map((post) => (
                    <Link
                      key={post.id}
                      href={`/${locale}/posts/${post.slug}`}
                      className="group block py-2 transition-colors"
                    >
                      <span className="font-mono text-xs text-muted-foreground">
                        {formatDate(post.created_at)}
                      </span>
                      <h3 className="mt-1 text-base font-medium group-hover:text-accent group-hover:underline">
                        {post.title}
                      </h3>
                      {post.excerpt && (
                        <p className="mt-1 text-sm text-muted-foreground line-clamp-2">
                          {post.excerpt}
                        </p>
                      )}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="py-20 text-center">
            <p className="text-muted-foreground">{t['archive.empty'] || 'Noch keine Artikel vorhanden.'}</p>
          </div>
        )}
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto max-w-3xl px-6 py-8">
          <Link href={`/${locale}`} className="font-mono text-xs text-muted-foreground transition-colors hover:text-foreground">
            ← {t['archive.back_home'] || 'Zurück zu Synthszr'}
          </Link>
        </div>
      </footer>
    </div>
  )
}
