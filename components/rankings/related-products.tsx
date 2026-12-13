import Link from 'next/link'
import { getRelatedRankedProducts } from '@/lib/rankings/leaderboard'
import { canonicalComparisonSlug } from '@/lib/rankings/comparisons'
import { VendorAvatar } from './vendor-avatar'

/** Server-gerendertes "Weitere Produkte in dieser Kategorie"-Modul: verlinkt
 *  Kategorie-Nachbarn im Ranking als echte <a href> — Crawl-Mesh gegen die
 *  ~3.300 Orphan-Produktseiten. */
export async function RelatedProducts({
  lang,
  categorySlug,
  categoryName,
  excludeSlug,
  currentName,
  heading,
}: {
  lang: string
  categorySlug: string
  categoryName: string
  excludeSlug: string
  currentName?: string
  heading: string
}) {
  let items: Awaited<ReturnType<typeof getRelatedRankedProducts>>
  try {
    // Je Kategorie gecacht (Egress-Befund 2026-10-03, s. leaderboard.ts).
    items = await getRelatedRankedProducts(categorySlug)
  } catch {
    return null // nicht essenziell — Seite darf ohne das Modul rendern
  }
  const related = items.filter((x) => x.slug !== excludeSlug).slice(0, 12)
  if (related.length === 0) return null

  const vsTargets =
    !excludeSlug.startsWith('unknown-')
      ? related.filter((x) => !x.slug.startsWith('unknown-') && x.mentionCount >= 3).slice(0, 3)
      : []

  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold mb-3">
        {heading}: {categoryName}
      </h2>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {related.map((x) => (
          <li key={x.slug}>
            <Link
              href={`/${lang}/rankings/${x.slug}`}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm transition-colors hover:border-foreground"
            >
              <VendorAvatar vendor={x.vendor} size={22} />
              <span className="font-medium truncate">{x.canonicalName}</span>
              <span className="ml-auto shrink-0 tabular-nums font-bold">{x.score}</span>
            </Link>
          </li>
        ))}
      </ul>
      {vsTargets.length > 0 && currentName && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium">{lang === 'de' ? 'Direktvergleich:' : 'Compare:'}</span>
          {vsTargets.map((x) => (
            <Link
              key={x.slug}
              href={`/${lang}/rankings/vs/${canonicalComparisonSlug(excludeSlug, x.slug)}`}
              className="rounded-md border border-border px-2 py-1 hover:border-foreground hover:text-foreground transition-colors"
            >
              {currentName} vs. {x.canonicalName}
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}
