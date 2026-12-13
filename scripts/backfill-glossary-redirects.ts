/**
 * Einmaliges Backfill-Skript für `slug_redirects` im Glossar + Dedupe-Lauf:
 * 1. Findet für bestehende `status = 'hidden'` Glossar-Einträge den eindeutigen
 *    veröffentlichten Ziel-Slug (via normalizeSlugForDedup oder exaktem
 *    canonical_name-Match in published.aliases).
 * 2. Führt `runGlossaryDedupe` aus (zuerst im Dry-Run prüfen!).
 *
 * Aufruf:
 *   npx tsx scripts/backfill-glossary-redirects.ts --dry-run
 *   npx tsx scripts/backfill-glossary-redirects.ts --apply
 */
import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { createAdminClient } from '../lib/supabase/admin'
import { normalizeSlugForDedup } from '../lib/glossary/generate'
import { upsertSlugRedirects } from '../lib/seo/slug-redirects'
import { runGlossaryDedupe } from '../lib/glossary/dedupe-run'

interface TermRow {
  id: string
  slug: string
  canonical_name: string
  aliases: string[] | null
  status: string
}

async function loadAllTerms(supabase: ReturnType<typeof createAdminClient>, status: 'published' | 'hidden') {
  const rows: TermRow[] = []
  for (let off = 0; ; off += 1000) {
    const { data, error } = await supabase
      .from('glossary_terms')
      .select('id, slug, canonical_name, aliases, status')
      .eq('status', status)
      .order('slug')
      .range(off, off + 999)
    if (error) throw new Error(`load ${status}: ${error.message}`)
    if (!data?.length) break
    rows.push(...(data as TermRow[]))
    if (data.length < 1000) break
  }
  return rows
}

async function main() {
  const apply = process.argv.includes('--apply')
  const supabase = createAdminClient()

  const [published, hidden] = await Promise.all([
    loadAllTerms(supabase, 'published'),
    loadAllTerms(supabase, 'hidden'),
  ])

  const pubByNormSlug = new Map<string, TermRow[]>()
  const pubByAliasName = new Map<string, TermRow[]>()

  for (const p of published) {
    const ns = normalizeSlugForDedup(p.slug)
    ;(pubByNormSlug.get(ns) ?? pubByNormSlug.set(ns, []).get(ns)!).push(p)
    for (const a of p.aliases ?? []) {
      const na = String(a).trim().toLowerCase()
      if (na.length < 3) continue
      ;(pubByAliasName.get(na) ?? pubByAliasName.set(na, []).get(na)!).push(p)
    }
  }

  const hiddenRedirects: Array<{ entityType: 'glossary'; fromSlug: string; toSlug: string }> = []
  for (const h of hidden) {
    const ns = normalizeSlugForDedup(h.slug)
    const slugMatches = pubByNormSlug.get(ns) ?? []
    if (slugMatches.length === 1 && slugMatches[0].slug !== h.slug) {
      hiddenRedirects.push({ entityType: 'glossary', fromSlug: h.slug, toSlug: slugMatches[0].slug })
      continue
    }
    const nn = h.canonical_name.trim().toLowerCase()
    if (nn.length >= 3) {
      const aliasMatches = pubByAliasName.get(nn) ?? []
      if (aliasMatches.length === 1 && aliasMatches[0].slug !== h.slug) {
        hiddenRedirects.push({ entityType: 'glossary', fromSlug: h.slug, toSlug: aliasMatches[0].slug })
      }
    }
  }

  console.log(JSON.stringify({
    mode: apply ? 'APPLY' : 'DRY_RUN',
    publishedCount: published.length,
    hiddenCount: hidden.length,
    hiddenRedirectsMatched: hiddenRedirects.length,
    sampleHiddenRedirects: hiddenRedirects.slice(0, 10),
  }, null, 2))

  const dedupeDry = await runGlossaryDedupe(supabase, { apply: false })
  console.log(JSON.stringify({
    dedupeClusterCount: dedupeDry.clusterCount,
    sampleDecisions: dedupeDry.decisions.slice(0, 20),
  }, null, 2))

  if (!apply) return

  const insertedHidden = await upsertSlugRedirects(supabase, hiddenRedirects)
  const dedupeApplied = await runGlossaryDedupe(supabase, { apply: true })
  console.log(JSON.stringify({
    insertedHidden,
    appliedClusters: dedupeApplied.clusterCount,
    hiddenSlugsNow: dedupeApplied.hiddenSlugs,
    articlesRelinked: dedupeApplied.articlesRelinked,
    articlesAffected: dedupeApplied.articlesAffected,
    errors: dedupeApplied.errors,
  }, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
