import { KNOWN_COMPANIES, KNOWN_PREMARKET_COMPANIES } from '@/lib/data/companies'
import { isExcludedCompanyName } from '@/lib/data/company-exclusions'
import { getCategoryCappedProducts } from '@/lib/rankings/leaderboard'
import { isAutolinkStopword } from '@/lib/rankings/product-exclusions'
import { escapeAttr, escapeHtml } from './tiptap-html-renderer'
import { getCompanyHref } from '@/lib/stock-synthszr/slug'

export const RATING_STYLES = {
  BUY: 'background-color: #00FF00; color: #000; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; text-decoration: none;',
  HOLD: 'background-color: #FFFF00; color: #000; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; text-decoration: none;',
  SELL: 'background-color: #FF4D00; color: #000; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; text-decoration: none;',
}

export const PERCENT_STYLES = {
  up: 'background-color: #00FF00; color: #000; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 12px;',
  down: 'background-color: #FF4D00; color: #000; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 12px;',
  neutral: 'background-color: #9CA3AF; color: #000; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 12px;',
}

export interface RatingData {
  company: string
  displayName: string
  rating: 'BUY' | 'HOLD' | 'SELL'
  type: 'public' | 'premarket'
  ticker?: string
  changePercent?: number
  direction?: 'up' | 'down' | 'neutral'
  isin?: string
}

interface BatchQuoteResult {
  company: string
  displayName: string
  ticker: string | null
  changePercent: number | null
  direction: 'up' | 'down' | 'neutral' | null
  rating: 'BUY' | 'HOLD' | 'SELL' | null
}

export interface ChartProductEntry {
  name: string
  slug: string
  rank: number | null
  trend: 'up' | 'down' | 'flat'
}

export const EMAIL_TREND = {
  up: { arrow: '↑', color: '#16a34a' },
  down: { arrow: '↓', color: '#dc2626' },
  flat: { arrow: '→', color: '#06b6d4' },
} as const

export const EMAIL_PILL_STYLE = {
  up: { arrow: '↑', color: '#16a34a', bg: 'rgba(57,255,20,0.18)' },
  down: { arrow: '↓', color: '#dc2626', bg: 'rgba(255,77,0,0.16)' },
  flat: { arrow: '→', color: '#0891b2', bg: 'rgba(0,255,255,0.22)' },
} as const

export const TREND_BG = { up: '#39FF14', down: '#FF4D00', flat: '#00FFFF' } as const

export async function fetchRatings(
  publicCompanies: string[],
  premarketCompanies: string[],
  baseUrl: string,
): Promise<Map<string, { rating: 'BUY' | 'HOLD' | 'SELL'; type: 'public' | 'premarket'; ticker?: string; changePercent?: number; direction?: 'up' | 'down' | 'neutral'; isin?: string }>> {
  const ratingsMap = new Map<string, { rating: 'BUY' | 'HOLD' | 'SELL'; type: 'public' | 'premarket'; ticker?: string; changePercent?: number; direction?: 'up' | 'down' | 'neutral'; isin?: string }>()

  try {
    const [publicResponse, premarketResponse] = await Promise.all([
      publicCompanies.length > 0
        ? fetch(`${baseUrl}/api/stock-synthszr/batch-quotes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ companies: publicCompanies }),
          }).then(r => r.json()).catch(() => ({ ok: false, quotes: [] }))
        : Promise.resolve({ ok: true, quotes: [] }),
      premarketCompanies.length > 0
        ? fetch(`${baseUrl}/api/premarket/batch-ratings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ companies: premarketCompanies }),
          }).then(r => r.json()).catch(() => ({ ok: false, ratings: [] }))
        : Promise.resolve({ ok: true, ratings: [] }),
    ])

    if (publicResponse.ok && publicResponse.quotes) {
      for (const q of publicResponse.quotes as BatchQuoteResult[]) {
        if (q.rating) {
          ratingsMap.set(q.company.toLowerCase(), {
            rating: q.rating,
            type: 'public',
            ticker: q.ticker ?? undefined,
            changePercent: q.changePercent ?? undefined,
            direction: q.direction ?? undefined,
          })
        }
      }
    }

    if (premarketResponse.ok && premarketResponse.ratings) {
      for (const r of premarketResponse.ratings) {
        if (r.rating) {
          ratingsMap.set(r.company.toLowerCase(), { rating: r.rating, type: 'premarket', isin: r.isin })
        }
      }
    }
  } catch (error) {
    console.error('[tiptap-to-html] Failed to fetch ratings:', error)
  }

  return ratingsMap
}

export function findCompaniesInText(text: string): {
  public: Array<{ apiName: string; displayName: string }>
  premarket: Array<{ apiName: string; displayName: string }>
} {
  const publicCompanies: Array<{ apiName: string; displayName: string }> = []
  const premarketCompanies: Array<{ apiName: string; displayName: string }> = []

  for (const [displayName, apiName] of Object.entries(KNOWN_COMPANIES)) {
    if (isExcludedCompanyName(displayName)) continue
    const regex = new RegExp(`\\b${displayName}s?(-[\\wäöüÄÖÜß]+)*\\b`, 'gi')
    const explicitRegex = new RegExp(`\\{${displayName}\\}`, 'gi')
    if (regex.test(text) || explicitRegex.test(text)) {
      publicCompanies.push({ apiName, displayName })
    }
  }

  for (const [displayName, apiName] of Object.entries(KNOWN_PREMARKET_COMPANIES)) {
    if (isExcludedCompanyName(displayName)) continue
    const escapedName = displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(`\\b${escapedName}s?\\b`, 'gi')
    const explicitRegex = new RegExp(`\\{${escapedName}\\}`, 'gi')
    if (regex.test(text) || explicitRegex.test(text)) {
      premarketCompanies.push({ apiName, displayName })
    }
  }

  return { public: publicCompanies, premarket: premarketCompanies }
}

export function generateVoteBadgesHtml(ratings: RatingData[], baseUrl: string, postSlug?: string, locale?: string): string {
  if (ratings.length === 0) return ''

  const badges = ratings.map((r, idx) => {
    const ratingStyle = RATING_STYLES[r.rating]
    const label = r.rating === 'BUY' ? 'Buy' : r.rating === 'HOLD' ? 'Hold' : 'Sell'
    const prefix = idx === 0 ? '<span style="font-weight: bold; text-transform: uppercase; font-size: 13px;">Synthszr Vote:</span> ' : ', '

    const localePath = locale && locale !== 'de' ? `/${locale}` : ''
    const href = postSlug
      ? `${baseUrl}${localePath}/posts/${postSlug}?${r.type === 'premarket' ? 'premarket' : 'stock'}=${encodeURIComponent(r.displayName)}`
      : '#'

    let companyInfo = r.displayName
    if (r.ticker) {
      companyInfo += ` <span style="color: #666;">(${r.ticker})</span>`
    }
    if (typeof r.changePercent === 'number' && r.direction) {
      const arrow = r.direction === 'up' ? '↑' : r.direction === 'down' ? '↓' : '→'
      const percentStyle = PERCENT_STYLES[r.direction]
      companyInfo += ` <span style="${percentStyle}">${arrow}${Math.abs(r.changePercent).toFixed(1)}%</span>`
    }

    return `${prefix}<a href="${href}" style="color: inherit; text-decoration: none;">${companyInfo}</a> <a href="${href}" style="${ratingStyle}">${label}</a><a href="${href}" style="color: #999; font-size: 11px; text-decoration: none; margin-left: 3px; vertical-align: middle;" title="Click for the detailed SYNTHSZR analysis">↗</a>`
  }).join('')

  return `<br/><span style="display: inline-block; margin-top: 8px;">${badges}</span>`
}

export function injectCompanyLinksIntoHtml(
  paraHtml: string,
  companies: Array<{ displayName: string; apiName: string }>,
  baseUrl: string,
  locale?: string,
): string {
  if (companies.length === 0) return paraHtml

  const effectiveLocale = locale || 'de'
  const sorted = [...companies].sort((a, b) => b.displayName.length - a.displayName.length)
  const linked = new Set<string>()
  const parts = paraHtml.split(/(<[^>]+>)/g)
  let insideAnchor = false

  return parts.map(part => {
    if (/^<a[\s>]/i.test(part)) { insideAnchor = true; return part }
    if (/^<\/a>/i.test(part)) { insideAnchor = false; return part }
    if (part.startsWith('<')) return part
    if (insideAnchor) return part

    let text = part
    for (const company of sorted) {
      if (linked.has(company.apiName)) continue
      const escaped = company.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      text = text.replace(new RegExp(`\\b${escaped}\\b`, 'i'), match => {
        linked.add(company.apiName)
        const href = `${baseUrl}${getCompanyHref(company.apiName, effectiveLocale)}`
        return `<a href="${href}" style="color: inherit; text-decoration: underline;">${match}</a>`
      })
    }
    return text
  }).join('')
}

export async function getChartProducts(): Promise<ChartProductEntry[]> {
  try {
    const capped = await getCategoryCappedProducts(50)
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const supabase = createAdminClient()
    const ids = capped.map((p) => p.id)
    const described = new Set<string>()
    for (let i = 0; i < ids.length; i += 300) {
      const { data } = await supabase
        .from('product_features_current')
        .select('product_id')
        .eq('dimension_key', '__description')
        .in('product_id', ids.slice(i, i + 300))
      for (const r of data ?? []) described.add(r.product_id as string)
    }
    return capped
      .filter((p) => described.has(p.id) && p.canonicalName.trim().length >= 4 && !isAutolinkStopword(p.canonicalName))
      .map((p) => ({ name: p.canonicalName, slug: p.slug, rank: p.catRank, trend: p.trend }))
  } catch {
    return []
  }
}

export function findProductsInText(text: string, products: ChartProductEntry[]): ChartProductEntry[] {
  const sorted = [...products].sort((a, b) => b.name.length - a.name.length)
  const taken: Array<{ s: number; e: number }> = []
  const seen = new Set<string>()
  const found: ChartProductEntry[] = []
  for (const p of sorted) {
    const escaped = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const m = new RegExp(`\\b${escaped}\\b`, 'i').exec(text)
    if (!m) continue
    const ov = taken.some((t) => t.s < m.index + m[0].length && t.e > m.index)
    if (ov || seen.has(p.slug)) continue
    taken.push({ s: m.index, e: m.index + m[0].length }); seen.add(p.slug); found.push(p)
  }
  return found.slice(0, 6)
}

export function generateChartsBadgesHtml(products: ChartProductEntry[], baseUrl: string, locale?: string): string {
  if (products.length === 0) return ''
  const localePath = locale && locale !== 'de' ? `/${locale}` : ''
  const items = products.map((p, idx) => {
    const prefix = idx === 0 ? '<span style="font-weight: bold; text-transform: uppercase; font-size: 13px;">Synthszr Charts:</span> ' : ', '
    const tr = EMAIL_TREND[p.trend ?? 'flat']
    const href = escapeAttr(`${baseUrl}${localePath}/rankings/${encodeURIComponent(p.slug)}`)
    const pos = p.rank ? `#${p.rank}` : ''
    return `${prefix}<a href="${href}" style="color: inherit; text-decoration: none;">${escapeHtml(p.name)}</a> <a href="${href}" style="color: ${tr.color}; font-weight: bold; font-size: 12px; text-decoration: none;">${tr.arrow}${pos}</a>`
  }).join('')
  return `<br/><span style="display: inline-block; margin-top: 8px;">${items}</span>`
}

export function generateChartPillsHtml(products: ChartProductEntry[], baseUrl: string, locale?: string): string {
  if (products.length === 0) return ''
  const localePath = locale && locale !== 'de' ? `/${locale}` : ''
  const items = products.map((p) => {
    const st = EMAIL_PILL_STYLE[p.trend ?? 'flat']
    const href = escapeAttr(`${baseUrl}${localePath}/rankings/${encodeURIComponent(p.slug)}`)
    const title = escapeAttr(
      p.rank ? `${p.name} (#${p.rank} — Synthszr Charts)` : `${p.name} — Synthszr Charts`,
    )
    return `<a href="${href}" title="${title}" style="display:inline-block;padding:1px 7px;margin-left:4px;border-radius:999px;background:${st.bg};font-family:'Space Mono',ui-monospace,SFMono-Regular,monospace;font-size:11px;font-weight:600;color:#111111;text-decoration:none;white-space:nowrap;vertical-align:middle;">${escapeHtml(p.name)} <span style="color:${st.color};font-weight:700;">${st.arrow}</span></a>`
  }).join('')
  return `<span style="margin-left:4px;vertical-align:middle;">${items}</span>`
}

export function injectProductLinksIntoHtml(paraHtml: string, products: ChartProductEntry[], baseUrl: string, locale?: string): string {
  if (products.length === 0) return paraHtml
  const localePath = locale && locale !== 'de' ? `/${locale}` : ''
  const sorted = [...products].sort((a, b) => b.name.length - a.name.length)
  const linked = new Set<string>()
  const parts = paraHtml.split(/(<[^>]+>)/g)
  let insideAnchor = false
  return parts.map((part) => {
    if (/^<a[\s>]/i.test(part)) { insideAnchor = true; return part }
    if (/^<\/a>/i.test(part)) { insideAnchor = false; return part }
    if (part.startsWith('<') || insideAnchor) return part

    const text = part
    const matches: Array<{ start: number; end: number; slug: string }> = []
    for (const p of sorted) {
      if (linked.has(p.slug)) continue
      const escaped = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const m = new RegExp(`\\b${escaped}\\b`, 'i').exec(text)
      if (!m) continue
      const overlap = matches.some((x) => x.start < m.index + m[0].length && x.end > m.index)
      if (overlap) continue
      matches.push({ start: m.index, end: m.index + m[0].length, slug: p.slug })
    }
    if (matches.length === 0) return text

    matches.sort((a, b) => a.start - b.start)
    let out = ''
    let last = 0
    for (const mt of matches) {
      if (mt.start < last) continue
      linked.add(mt.slug)
      out += text.slice(last, mt.start)
      out += `<a href="${escapeAttr(`${baseUrl}${localePath}/rankings/${encodeURIComponent(mt.slug)}`)}" style="color: inherit; text-decoration: underline;">${text.slice(mt.start, mt.end)}</a>`
      last = mt.end
    }
    out += text.slice(last)
    return out
  }).join('')
}
