import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'

export type RedirectEntityType = 'glossary' | 'ranking'

type AdminClient = ReturnType<typeof createAdminClient>

async function lookupRedirectChain(
  entityType: RedirectEntityType,
  fromSlug: string,
): Promise<string | null> {
  if (!fromSlug) return null
  try {
    const supabase = createAdminClient()
    let current = fromSlug
    const visited = new Set<string>([fromSlug])
    let resolved: string | null = null

    for (let hop = 0; hop < 3; hop++) {
      const { data, error } = await supabase
        .from('slug_redirects')
        .select('to_slug')
        .eq('entity_type', entityType)
        .eq('from_slug', current)
        .maybeSingle()
      if (error) {
        console.error(`[slug-redirects] lookup (${entityType}:${current}):`, error.message)
        return resolved
      }
      const nextSlug = (data?.to_slug as string | undefined) ?? null
      if (!nextSlug || visited.has(nextSlug)) break
      visited.add(nextSlug)
      resolved = nextSlug
      current = nextSlug
    }

    return resolved
  } catch (err) {
    console.error(`[slug-redirects] unexpected error (${entityType}:${fromSlug}):`, err)
    return null
  }
}

const resolveSlugRedirectCached = unstable_cache(
  (entityType: RedirectEntityType, fromSlug: string) => lookupRedirectChain(entityType, fromSlug),
  ['slug-redirect-v1'],
  { revalidate: 3600, tags: ['slug-redirects'] },
)

/**
 * Löst 301-Weiterleitungen für zusammengeführte/versteckte Glossar- oder Ranking-Slugs auf.
 * Gecacht (1h) und fail-safe (gibt null bei Fehler zurück).
 */
export async function resolveSlugRedirect(
  entityType: RedirectEntityType,
  fromSlug: string,
): Promise<string | null> {
  return resolveSlugRedirectCached(entityType, fromSlug)
}

/**
 * Schreibt bzw. aktualisiert Redirect-Einträge in `slug_redirects`.
 * Filtert Selbst-Redirects (`fromSlug === toSlug`) und Duplikate heraus.
 */
export async function upsertSlugRedirects(
  supabase: AdminClient,
  entries: Array<{ entityType: RedirectEntityType; fromSlug: string; toSlug: string }>,
): Promise<number> {
  const deduped = new Map<string, { entity_type: RedirectEntityType; from_slug: string; to_slug: string }>()
  for (const e of entries) {
    const fromSlug = e.fromSlug.trim()
    const toSlug = e.toSlug.trim()
    if (!fromSlug || !toSlug || fromSlug === toSlug) continue
    deduped.set(`${e.entityType}:${fromSlug}`, {
      entity_type: e.entityType,
      from_slug: fromSlug,
      to_slug: toSlug,
    })
  }
  const rows = [...deduped.values()]
  if (rows.length === 0) return 0

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200)
    const { error } = await supabase
      .from('slug_redirects')
      .upsert(chunk, { onConflict: 'entity_type,from_slug' })
    if (error) {
      console.error('[slug-redirects] upsert failed:', error.message)
      throw new Error(`slug_redirects upsert: ${error.message}`)
    }
  }
  return rows.length
}
