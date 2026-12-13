/**
 * Einmaliges Backfill-Skript für deutsche Aktien-Analysen (`stock_synthszr_cache.data_de`).
 * Lädt die aktuellsten Cache-Einträge bekannter börsennotierter Firmen (`COMPANY_TICKERS`),
 * bei denen `data_de IS NULL` ist, und übersetzt sie mit Concurrency 5.
 *
 * Aufruf:
 *   npx tsx scripts/backfill-stock-de.ts
 */
import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { createAdminClient } from '../lib/supabase/admin'
import { COMPANY_TICKERS } from '../lib/data/company-tickers'
import { translateStockSynthszrToDe } from '../lib/stock-synthszr/translate-de'
import type { StockSynthszrResult } from '../lib/stock-synthszr/types'

interface CacheRow {
  id: string
  company: string
  currency: string
  data: StockSynthszrResult | null
  data_de: StockSynthszrResult | null
  created_at: string
}

async function main() {
  const supabase = createAdminClient()
  const { data: rows, error } = await supabase
    .from('stock_synthszr_cache')
    .select('id, company, currency, data, data_de, created_at')
    .is('data_de', null)
    .order('created_at', { ascending: false })
    .limit(1000)

  if (error) throw new Error(`cache load failed: ${error.message}`)

  const latestPerCompany = new Map<string, CacheRow>()
  for (const r of (rows ?? []) as CacheRow[]) {
    const key = r.company?.trim().toLowerCase()
    if (!key || !(key in COMPANY_TICKERS) || !r.data?.executive_summary) continue
    if (!latestPerCompany.has(key)) {
      latestPerCompany.set(key, r)
    }
  }

  const queue = [...latestPerCompany.values()]
  console.log(`Found ${queue.length} public companies needing DE stock translation.`)

  let translated = 0
  let failed = 0
  const CONCURRENCY = 5

  async function worker() {
    while (queue.length > 0) {
      const row = queue.shift()
      if (!row || !row.data) break
      const de = await translateStockSynthszrToDe(row.data)
      if (!de) {
        failed++
        console.warn(`  [fail] ${row.company} (${row.currency})`)
        continue
      }
      const { error: upErr } = await supabase
        .from('stock_synthszr_cache')
        .update({ data_de: de })
        .eq('id', row.id)
      if (upErr) {
        failed++
        console.warn(`  [db-err] ${row.company}: ${upErr.message}`)
        continue
      }
      translated++
      if (translated % 10 === 0 || queue.length === 0) {
        console.log(`  Progress: translated=${translated}, failed=${failed}, remaining=${queue.length}`)
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  console.log(JSON.stringify({ totalTargeted: latestPerCompany.size, translated, failed }))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
