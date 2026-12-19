/**
 * Convert TipTap JSON content to email-friendly HTML
 * Shared module for newsletter email generation
 */

import { KNOWN_COMPANIES, KNOWN_PREMARKET_COMPANIES } from '@/lib/data/companies'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import { PODCAST_APPLE, PODCAST_SPOTIFY } from '@/lib/podcast/platform-links'
import { applyDateToHeadline } from '@/lib/tip-promos/headline'
import { isLanguageSwitchPromoUrl } from '@/lib/tip-promos/link'
import {
  barometerHtml,
  convertNodeToHtml,
  convertTiptapToHtml,
  escapeAttr,
  escapeHtml,
  extractTextFromNode,
  sanitizeHtmlForEmail,
  stripLexFragments,
  type TiptapDoc,
  type TiptapNode,
} from './tiptap-html-renderer'
import {
  fetchRatings,
  findCompaniesInText,
  findProductsInText,
  generateChartPillsHtml,
  generateChartsBadgesHtml,
  getChartProducts,
  injectProductLinksIntoHtml,
  TREND_BG,
  type ChartProductEntry,
} from './email-badges'

export type { TiptapDoc, TiptapNode }
export { convertTiptapToHtml }

export interface ArticleThumbnail {
  article_index: number
  image_url: string
  vote_color?: string
}

/**
 * Convert post content to email-friendly HTML (sync version for backwards compatibility)
 * Handles both TipTap JSON objects and JSON strings
 */
export function generateEmailContent(post: { content?: unknown; excerpt?: string }): string {
  const rawContent = post.content

  if (typeof rawContent === 'string') {
    try {
      const parsed = JSON.parse(rawContent)
      if (parsed && typeof parsed === 'object' && parsed.type === 'doc') {
        return convertTiptapToHtml(parsed as TiptapDoc)
      }
    } catch (error) {
      console.warn('[tiptap-to-html] JSON parse failed, using escaped raw:',
        error instanceof Error ? error.message : 'unknown')
      return escapeHtml(rawContent)
    }
    return escapeHtml(rawContent)
  }

  if (rawContent && typeof rawContent === 'object') {
    return convertTiptapToHtml(rawContent as TiptapDoc)
  }

  return escapeHtml(post.excerpt || '')
}

/**
 * Pre-process TipTap JSON: extract source links (→ [Source](url)) from paragraphs
 * after H2 headings and embed them as favicon + link into the heading itself.
 * Mirrors the DOM-based processNewsHeadings() used in the web renderer.
 */
function processSourceLinksIntoHeadings(doc: TiptapDoc): void {
  if (!doc.content) return

  for (let i = 0; i < doc.content.length; i++) {
    const node = doc.content[i]
    if (node.type !== 'heading' || Number(node.attrs?.level) !== 2) continue

    const headingText = extractTextFromNode(node).toLowerCase()
    if (headingText.includes('synthszr take') || headingText.includes('synthszr contra') || headingText.includes('mattes synthese')) continue

    // Search next 1-3 paragraphs for a source link with arrow
    for (let j = i + 1; j < Math.min(i + 4, doc.content.length); j++) {
      const sibling = doc.content[j]
      if (sibling.type === 'heading') break
      if (sibling.type !== 'paragraph' || !sibling.content) continue

      let sourceUrl: string | null = null
      let sourceLinkIndex = -1

      for (let k = 0; k < sibling.content.length; k++) {
        const child = sibling.content[k]

        // Case 1: Link text starts with → (e.g. "→ Techmeme")
        if (child.type === 'text' && child.marks?.some(m => m.type === 'link')) {
          if (child.text?.trim().startsWith('→')) {
            sourceUrl = child.marks.find(m => m.type === 'link')?.attrs?.href || null
            sourceLinkIndex = k
            break
          }
        }

        // Case 2: Arrow in preceding text node, link follows
        if (child.type === 'text' && child.text?.includes('→') && !child.marks?.some(m => m.type === 'link')) {
          const next = sibling.content[k + 1]
          if (next?.type === 'text' && next.marks?.some(m => m.type === 'link')) {
            sourceUrl = next.marks!.find(m => m.type === 'link')?.attrs?.href || null
            sourceLinkIndex = k
            break
          }
        }
      }

      if (!sourceUrl) continue

      // Extract favicon domain
      let faviconDomain: string
      try {
        faviconDomain = new URL(sourceUrl).hostname
      } catch {
        break
      }
      const cleanUrl = sanitizeUrl(sourceUrl)
      if (!cleanUrl) break

      // Mark heading with source info for convertNodeToHtml to render favicon + link
      node.attrs = {
        ...node.attrs,
        sourceUrl: cleanUrl,
        faviconDomain,
      }

      // Remove the arrow + source link from the paragraph
      if (sourceLinkIndex >= 0) {
        // Remove arrow text node (clean up → and whitespace)
        const arrowNode = sibling.content[sourceLinkIndex]
        if (arrowNode.marks?.some(m => m.type === 'link')) {
          // Case 1: Arrow is inside the link — just remove the link node
          sibling.content.splice(sourceLinkIndex, 1)
        } else {
          // Case 2: Arrow is in a text node, link is next node
          arrowNode.text = (arrowNode.text || '').replace(/\s*→\s*$/, '').replace(/\s*→\s*/, '')
          if (!arrowNode.text.trim()) {
            sibling.content.splice(sourceLinkIndex, 1)
          }
          // Remove the link node that follows
          const linkIdx = sibling.content.findIndex((c, idx) =>
            idx >= sourceLinkIndex && c.type === 'text' && c.marks?.some(m => m.type === 'link' && m.attrs?.href === sourceUrl)
          )
          if (linkIdx >= 0) sibling.content.splice(linkIdx, 1)
        }

        // Clean trailing period/empty text
        const lastChild = sibling.content[sibling.content.length - 1]
        if (lastChild?.type === 'text') {
          lastChild.text = (lastChild.text || '').replace(/\.\s*$/, '').replace(/\s+$/, '')
          if (!lastChild.text) sibling.content.pop()
        }
      }

      break // Found source for this heading, move on
    }
  }
}

/**
 * Convert post content to email-friendly HTML with Synthszr Vote badges
 * Async version that fetches ratings (with ticker/percent for public companies) from APIs
 * Optionally includes article thumbnails before H2 headings
 *
 * @param originalContent - Optional original German content for company detection.
 *                          Use this when displaying translated content to ensure
 *                          {Company} tags are found even if translation didn't preserve them.
 */
export interface TipPromoEmailInput {
  headline: string
  body: string
  link_url: string
  cta_label?: string
  gradient_from: string
  gradient_to: string
  gradient_direction: string
  text_color: string
  type?: 'static' | 'podcast'
  podcast?: { episodeTitle: string | null; episodeSubtitle: string | null; appleUrl: string | null } | null
}

export async function generateEmailContentWithVotes(
  post: { content?: unknown; excerpt?: string; slug?: string },
  baseUrl: string,
  thumbnails?: ArticleThumbnail[],
  locale?: string,
  originalContent?: unknown,
  tipPromo?: TipPromoEmailInput | null,
  referralTokenPlaceholder?: string,
  preferencesUrlPlaceholder?: string,
): Promise<string> {
  const rawContent = post.content
  let doc: TiptapDoc | null = null

  // Parse content
  if (typeof rawContent === 'string') {
    try {
      const parsed = JSON.parse(rawContent)
      if (parsed && typeof parsed === 'object' && parsed.type === 'doc') {
        doc = parsed as TiptapDoc
      } else {
        return escapeHtml(rawContent)
      }
    } catch (error) {
      console.warn('[tiptap-to-html] JSON parse failed in generateEmailContentWithVotes:',
        error instanceof Error ? error.message : 'unknown')
      return escapeHtml(rawContent)
    }
  } else if (rawContent && typeof rawContent === 'object') {
    doc = rawContent as TiptapDoc
  }

  // Direktiven raus, BEVOR gerendert wird — und VOR dem Guard, damit das
  // content-Narrowing danach erhalten bleibt. Knotenuebergreifend, weil die
  // Mark-Injektion den Tag in `{lex:` | Begriff | `}` zerlegt (s.
  // stripLexFragments). Eine Stelle wirkt fuer beide Renderpfade (mit und ohne
  // Satz-Hervorhebung).
  if (doc) doc = stripLexFragments(doc)

  if (!doc || !doc.content) {
    return escapeHtml(post.excerpt || '')
  }

  // For company detection, prefer original content (German) if provided
  // This ensures {Company} tags are found even if translation didn't preserve them
  let companySourceDoc: TiptapDoc = doc
  if (originalContent) {
    if (typeof originalContent === 'string') {
      try {
        const parsed = JSON.parse(originalContent)
        if (parsed && typeof parsed === 'object' && parsed.type === 'doc') {
          companySourceDoc = parsed as TiptapDoc
        }
      } catch {
        // Fall back to translated content
      }
    } else if (originalContent && typeof originalContent === 'object') {
      companySourceDoc = originalContent as TiptapDoc
    }
  }

  // Pre-process: extract source links from paragraphs into H2 headings (favicon + link)
  processSourceLinksIntoHeadings(doc)

  // Extract full text from ORIGINAL content to find ALL companies
  // This ensures company tags are detected even when translations don't preserve them
  const companySourceText = companySourceDoc.content?.map(node => extractTextFromNode(node)).join(' ') || ''
  const allCompaniesInDoc = findCompaniesInText(companySourceText)

  // Collect all public and premarket companies
  const allPublicCompanies = new Set<string>()
  const allPremarketCompanies = new Set<string>()

  allCompaniesInDoc.public.forEach(c => allPublicCompanies.add(c.apiName))
  allCompaniesInDoc.premarket.forEach(c => allPremarketCompanies.add(c.apiName))

  // First pass: find all Synthszr Take paragraphs for vote badges
  const synthszrTakeParagraphs: { index: number; text: string }[] = []

  doc.content.forEach((node, index) => {
    if (node.type === 'paragraph') {
      const text = extractTextFromNode(node)
      if (/synthszr (take|contra|update):?/i.test(text)) {
        // Get text from surrounding paragraphs too (news context)
        let contextText = text
        // Look at previous 3 nodes for context
        for (let i = Math.max(0, index - 3); i < index; i++) {
          contextText = extractTextFromNode(doc!.content![i]) + ' ' + contextText
        }
        synthszrTakeParagraphs.push({ index, text: contextText })
      }
    }
  })

  // Collect companies for Synthszr Take vote badges
  const paragraphCompanies = new Map<number, { public: Array<{ apiName: string; displayName: string }>; premarket: Array<{ apiName: string; displayName: string }> }>()

  for (const para of synthszrTakeParagraphs) {
    const companies = findCompaniesInText(para.text)
    paragraphCompanies.set(para.index, companies)
  }

  // Synthszr Charts (ersetzen die Vote-Badges): Chart-Produkte laden + je Take-
  // Abschnitt die genannten Produkte.
  const chartProducts = await getChartProducts()
  const paragraphProducts = new Map<number, ChartProductEntry[]>()
  for (const para of synthszrTakeParagraphs) {
    paragraphProducts.set(para.index, findProductsInText(para.text, chartProducts))
  }

  // Artikel-Abschnitte (von H2 bis zur nächsten H2, ohne Synthese-Headings)
  const articleSections: Array<{ startIndex: number; endIndex: number }> = []
  let currentArticleStart: number | null = null

  doc.content.forEach((node, index) => {
    if (node.type === 'heading' && (node.attrs?.level === 2 || node.attrs?.level === '2')) {
      const headingText = extractTextFromNode(node).toLowerCase()
      if (!headingText.includes('synthszr take') && !headingText.includes('synthszr contra') && !headingText.includes('mattes synthese')) {
        if (currentArticleStart !== null) {
          articleSections.push({ startIndex: currentArticleStart, endIndex: index - 1 })
        }
        currentArticleStart = index
      }
    }
  })
  if (currentArticleStart !== null) {
    articleSections.push({ startIndex: currentArticleStart, endIndex: doc.content.length - 1 })
  }

  // Leitartikel-Fallback (keine Synthszr-Take-Marker im gesamten Post):
  // Daumen + Prototyp-Chart-Pills hängen am letzten Absatz jeder H2-Sektion.
  const leitartikelTargetIndices = new Set<number>()
  if (synthszrTakeParagraphs.length === 0) {
    for (const section of articleSections) {
      let lastParaIdx = -1
      let sectionText = ''
      for (let i = section.startIndex; i <= section.endIndex; i++) {
        const n = doc.content[i]
        if (!n) continue
        const txt = extractTextFromNode(n).trim()
        if (txt) sectionText += (sectionText ? ' ' : '') + txt
        if (n.type === 'paragraph' && txt && !txt.startsWith('Update-Quellen:')) {
          lastParaIdx = i
        }
      }
      if (lastParaIdx >= 0) {
        leitartikelTargetIndices.add(lastParaIdx)
        paragraphProducts.set(lastParaIdx, findProductsInText(sectionText, chartProducts))
      }
    }
  }

  // ALSO scan for explicit {Company} tags in the ENTIRE document
  // This catches companies tagged anywhere, not just near "Synthszr Take" sections
  const explicitTagPattern = /\{([^}]+)\}/g
  const explicitMatches = [...companySourceText.matchAll(explicitTagPattern)]

  if (explicitMatches.length > 0) {
    const explicitCompanies: Array<{ apiName: string; displayName: string }> = []
    const explicitPremarketCompanies: Array<{ apiName: string; displayName: string }> = []

    for (const match of explicitMatches) {
      const taggedName = match[1].trim()

      // Check against KNOWN_COMPANIES (case-insensitive)
      for (const [displayName, apiName] of Object.entries(KNOWN_COMPANIES)) {
        if (displayName.toLowerCase() === taggedName.toLowerCase()) {
          if (!explicitCompanies.find(c => c.apiName === apiName)) {
            explicitCompanies.push({ apiName, displayName })
          }
          break
        }
      }

      // Check against KNOWN_PREMARKET_COMPANIES (case-insensitive)
      for (const [displayName, apiName] of Object.entries(KNOWN_PREMARKET_COMPANIES)) {
        if (displayName.toLowerCase() === taggedName.toLowerCase()) {
          if (!explicitPremarketCompanies.find(c => c.apiName === apiName)) {
            explicitPremarketCompanies.push({ apiName, displayName })
          }
          break
        }
      }
    }

    // If we found explicit companies not covered by Synthszr Take sections,
    // add them to the last paragraph
    if (explicitCompanies.length > 0 || explicitPremarketCompanies.length > 0) {
      // Find companies already covered by Synthszr Take paragraphs
      const existingApiNames = new Set<string>()
      paragraphCompanies.forEach(pc => {
        pc.public.forEach(c => existingApiNames.add(c.apiName))
        pc.premarket.forEach(c => existingApiNames.add(c.apiName))
      })

      const newCompanies = explicitCompanies.filter(c => !existingApiNames.has(c.apiName))
      const newPremarketCompanies = explicitPremarketCompanies.filter(c => !existingApiNames.has(c.apiName))

      if (newCompanies.length > 0 || newPremarketCompanies.length > 0) {
        // Find the last paragraph index
        let lastParagraphIndex = -1
        doc.content.forEach((node, index) => {
          if (node.type === 'paragraph') {
            lastParagraphIndex = index
          }
        })

        if (lastParagraphIndex >= 0 && !paragraphCompanies.has(lastParagraphIndex)) {
          paragraphCompanies.set(lastParagraphIndex, {
            public: newCompanies,
            premarket: newPremarketCompanies
          })
        }
      }
    }
  }

  // Fetch ratings (includes ticker/percent for public companies)
  const ratingsMap = (allPublicCompanies.size > 0 || allPremarketCompanies.size > 0)
    ? await fetchRatings(Array.from(allPublicCompanies), Array.from(allPremarketCompanies), baseUrl)
    : new Map<string, { rating: 'BUY' | 'HOLD' | 'SELL'; type: 'public' | 'premarket'; ticker?: string; changePercent?: number; direction?: 'up' | 'down' | 'neutral'; isin?: string }>()

  // Build company link data: companies with ratings get linked to their company pages
  // (mirrors the web renderer's companyLinkData from rating-links.ts)
  const companyLinkData: Array<{ displayName: string; apiName: string }> = []
  for (const c of allCompaniesInDoc.public) {
    if (ratingsMap.has(c.apiName.toLowerCase())) {
      companyLinkData.push({ displayName: c.displayName, apiName: c.apiName })
    }
  }
  for (const c of allCompaniesInDoc.premarket) {
    if (ratingsMap.has(c.apiName.toLowerCase())) {
      companyLinkData.push({ displayName: c.displayName, apiName: c.apiName })
    }
  }

  // Pre-process: find article sections and their best vote colors
  // Each article section is from one H2 to the next H2 (excluding Synthszr Take headings)
  const votePriority: Record<string, number> = { 'BUY': 3, 'HOLD': 2, 'SELL': 1 }
  const voteColors: Record<string, string> = {
    'BUY': '#00FF00',
    'HOLD': '#FFFF00',
    'SELL': '#FF4D00',
    'NONE': '#00FFFF'
  }

  // Thumbnail-Farbe pro Artikel-Abschnitt nach dem Produkt-TREND (statt Company-Vote):
  // das prominenteste genannte Chart-Produkt (höchster Score) bestimmt die Farbe.
  const articleVoteColors: string[] = articleSections.map(section => {
    let sectionText = ''
    for (let i = section.startIndex; i <= section.endIndex && doc.content; i++) {
      sectionText += ' ' + extractTextFromNode(doc.content[i])
    }
    const prods = findProductsInText(sectionText, chartProducts)
    // Trend-Priorität: ein steigendes Produkt → grün; sonst fallend → rot; sonst cyan.
    const hasUp = prods.some((p) => p.trend === 'up')
    const hasDown = prods.some((p) => p.trend === 'down')
    return TREND_BG[hasUp ? 'up' : hasDown ? 'down' : 'flat']
  })

  // Track article index for thumbnails (H2 headings that aren't Synthszr Take)
  let articleIndex = 0
  const thumbnailMap = new Map<number, ArticleThumbnail>()
  if (thumbnails) {
    for (const t of thumbnails) {
      thumbnailMap.set(t.article_index, t)
    }
  }

  // Convert to HTML with vote badges and thumbnails
  // Anker des laufenden Abschnitts fuer die Barometer-Links: die queueItemId der
  // zuletzt gesehenen H2. Genau derselbe Schluessel, den das Web-Barometer
  // verwendet (s. lib/tiptap/dom-processors/take-barometer.ts) — nur so landen
  // Stimmen aus der Mail und von der Website in derselben Auswertung.
  let abschnittsAnker: string | null = null

  const htmlParts = doc.content.map((node, index) => {
    let prefix = ''
    if (node.type === 'heading' && (node.attrs?.level === 2 || node.attrs?.level === '2')) {
      const qid = (node.attrs as { queueItemId?: unknown } | undefined)?.queueItemId
      if (typeof qid === 'string' && qid) abschnittsAnker = qid
    }

    // Check if this is an H2 heading (article heading)
    if (node.type === 'heading' && (node.attrs?.level === 2 || node.attrs?.level === '2')) {
      const headingText = extractTextFromNode(node).toLowerCase()
      // Skip "Synthszr Take", "Synthszr Contra" and "Mattes Synthese" headings
      if (!headingText.includes('synthszr take') && !headingText.includes('synthszr contra') && !headingText.includes('mattes synthese')) {
        const thumbnail = thumbnailMap.get(articleIndex)
        if (thumbnail?.image_url) {
          // Add separator and centered circular thumbnail before article
          // Route image through the newsletter thumbnail proxy which composites the
          // vote-color background into the PNG — dark-mode email clients can't override pixels.
          // Use dynamically calculated vote color from current ratings (same logic as before).
          const bgHex = (articleVoteColors[articleIndex] || '#00FFFF').replace('#', '')
          const proxiedSrc = `${baseUrl}/api/newsletter/thumbnail-image?url=${encodeURIComponent(thumbnail.image_url)}&bg=${bgHex}`
          const isFirst = articleIndex === 0
          prefix = `${!isFirst ? '<div style="height: 32px;"></div>' : ''}
<div style="text-align: center; margin: 24px 0;">
  <div style="width: 302px; height: 302px; border-radius: 50%; overflow: hidden; margin: 0 auto;">
    <img src="${proxiedSrc}" alt="" width="302" height="302" style="width: 100%; height: 100%; object-fit: cover; display: block;" />
  </div>
</div>`
        }
        articleIndex++
      }
    }

    let baseHtml = convertNodeToHtml(node, locale ?? 'de')

    // Produkt-Links in den Absatztext injizieren (statt Company-Links)
    if (node.type === 'paragraph' && chartProducts.length > 0) {
      baseHtml = injectProductLinksIntoHtml(baseHtml, chartProducts, baseUrl, locale)
    }

    // Synthszr-Charts-Badges an Synthszr-Take-Absätze (oder Prototyp-Pills an Leitartikel-Sektionsenden)
    const isLeitartikelTarget = leitartikelTargetIndices.has(index)
    const daumen = barometerHtml(node, abschnittsAnker, post.slug, locale, isLeitartikelTarget)
    const prods = paragraphProducts.get(index)
    if (prods && prods.length > 0) {
      const chartsBadges = isLeitartikelTarget
        ? generateChartPillsHtml(prods, baseUrl, locale)
        : generateChartsBadgesHtml(prods, baseUrl, locale)
      // Daumen zuerst, dann die Charts — beide INNERHALB des Absatzes, damit sie
      // in derselben Zeile wie der letzte Satz bleiben (Betreiber-Wunsch).
      return prefix + baseHtml.replace(/<\/p>\s*$/, `${daumen}${chartsBadges}</p>`)
    }

    return prefix + (daumen ? baseHtml.replace(/<\/p>\s*$/, `${daumen}</p>`) : baseHtml)
  })

  let html = htmlParts.join('\n')

  // Inject tip-promo box just before the first Synthszr Take paragraph.
  // The paragraph is emitted with a recognizable class/wrapper by the
  // Synthszr-Take styling pass; we match on the leading label case-insensitively.
  if (tipPromo) {
    const safeCssToken = (val: string, fallback: string): string => {
      const t = (val || '').trim()
      if (!t || !/^[#a-zA-Z0-9\s(),.%-]+$/.test(t)) return fallback
      if (/url\s*\(|expression\s*\(|;|<|>|['"]/i.test(t)) return fallback
      return t
    }
    const safeGradDir = safeCssToken(tipPromo.gradient_direction, '135deg')
    const safeGradFrom = safeCssToken(tipPromo.gradient_from, '#f4f4f5')
    const safeGradTo = safeCssToken(tipPromo.gradient_to, '#e4e4e7')
    const safeTextColor = safeCssToken(tipPromo.text_color, '#111111')
    const gradient = `linear-gradient(${safeGradDir}, ${safeGradFrom}, ${safeGradTo})`
    const isPodcast = tipPromo.type === 'podcast' && !!tipPromo.podcast
    const headlineText = isPodcast
      ? applyDateToHeadline(tipPromo.headline)
      : tipPromo.headline
    let promoInner: string
    if (isPodcast) {
      // Table layout keeps the two buttons side-by-side on narrow mobile email
      // clients (inline-block would wrap). Each button is a single PNG with the
      // white rounded background baked in — email dark mode (Gmail iOS) inverts
      // CSS backgrounds but not image pixels, so a CSS white bg turned dark and
      // hid the black "Apple Podcast" text. A baked-in white button stays white.
      const badgeBtn = (url: string, buttonImg: string, name: string) =>
        `<a href="${escapeAttr(sanitizeUrl(url) || '#')}" style="display:block;text-decoration:none;"><img src="${escapeAttr(baseUrl + buttonImg)}" alt="${escapeAttr(name)}" width="150" style="width:150px;height:auto;border:0;display:block;" /></a>`
      const appleUrl = tipPromo.podcast!.appleUrl || PODCAST_APPLE.url
      // Headline + title + subtitle as a transparent PNG (black text). Gmail iOS
      // dark mode inverts CSS text (black→white) but not image pixels, so HTML
      // text turned white and vanished on the light green box; the image stays
      // black-on-green in every client/mode (same trick as the buttons).
      const textImg = `${baseUrl}/api/newsletter/podcast-promo-text?headline=${encodeURIComponent(headlineText)}&title=${encodeURIComponent(tipPromo.podcast!.episodeTitle ?? '')}&subtitle=${encodeURIComponent(tipPromo.podcast!.episodeSubtitle ?? '')}`
      promoInner = `<img src="${escapeAttr(textImg)}" alt="${escapeAttr(headlineText)}" width="520" style="width:100%;max-width:520px;height:auto;border:0;display:block;margin:0 auto;" />
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:14px auto 0;"><tr>
        <td style="padding:0 5px;">${badgeBtn(appleUrl, PODCAST_APPLE.buttonImage, PODCAST_APPLE.name)}</td>
        <td style="padding:0 5px;">${badgeBtn(PODCAST_SPOTIFY.url, PODCAST_SPOTIFY.buttonImage, PODCAST_SPOTIFY.name)}</td>
      </tr></table>`
    } else {
      const bodyHtml = sanitizeHtmlForEmail(tipPromo.body)
      // Interne Links absolut machen. Referral-Links bekommen zusätzlich den
      // empfängerbezogenen Platzhalter, den der Versand pro Empfänger durch
      // einen `referral`-Token ersetzt (SEC-001) — die Subscriber-UUID wird
      // nirgends mehr angehängt.
      const rawHref = (tipPromo.link_url || '').trim()
      const isSingleSlashRelative = rawHref.startsWith('/') && !rawHref.startsWith('//')
      const isReferralLink = isSingleSlashRelative && rawHref.includes('/referral')
      const promoHref =
        preferencesUrlPlaceholder && isLanguageSwitchPromoUrl(rawHref)
          ? preferencesUrlPlaceholder
          : isSingleSlashRelative
            ? `${baseUrl}${rawHref}${isReferralLink && referralTokenPlaceholder ? `${rawHref.includes('?') ? '&' : '?'}token=${referralTokenPlaceholder}` : ''}`
            : sanitizeUrl(rawHref)
      const ctaHtml = promoHref && tipPromo.cta_label
        ? `<div style="margin-top:8px;"><a href="${escapeAttr(promoHref)}" style="color:${escapeAttr(safeTextColor)};font-weight:600;text-decoration:underline;">${escapeHtml(tipPromo.cta_label)}</a></div>`
        : ''
      promoInner = `<div style="line-height:1.45;">${bodyHtml}</div>
      ${ctaHtml}`
    }
    // Podcast headline is baked into the text image; only static promos render the
    // headline as (invertible, but light-bg) HTML.
    const headlineDiv = isPodcast
      ? ''
      : `<div style="font-weight:700;letter-spacing:0.15em;text-transform:uppercase;font-size:12px;margin-bottom:6px;">${escapeHtml(headlineText)}</div>`
    const box = `
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:20px 0;">
  <tr><td>
    <div style="background:${escapeAttr(gradient)};color:${escapeAttr(safeTextColor)};border-radius:12px;padding:14px 18px;text-align:center;font-family:inherit;">
      ${headlineDiv}
      ${promoInner}
    </div>
  </td></tr>
</table>`.trim()
    // Match <p …> whose visible text starts with "Synthszr Take" (allowing any
    // prior inline tags like <strong>, <span>, whitespace, nbsp).
    const firstTakeRe = /<p\b[^>]*>(?:\s|&nbsp;|<[^>]+>)*synthszr\s*(?:take|update)/i
    const m = html.match(firstTakeRe)
    if (m && typeof m.index === 'number') {
      html = html.slice(0, m.index) + box + '\n' + html.slice(m.index)
    }
  }

  return html
}
