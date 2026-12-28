"use client"

// TipTap content renderer with Synthszr Vote badges
// Supports: DE, EN, NDS (Low German), CS (Czech) translations

import { useEffect, useMemo, useRef, useState, useCallback } from "react"
import { useSearchParams } from "next/navigation"
import { useEditor, EditorContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import Link from "@tiptap/extension-link"
import { createPortal } from "react-dom"
import { HeadingWithQueueId } from "@/lib/tiptap/heading-with-queue-id"
import { GlossaryLinkMark } from "@/lib/tiptap/glossary-link-mark"
import { applyTypographicQuotes } from "@/lib/typography/quotes"
import { StockSynthszrLayer } from "../stock-synthszr-layer"
import { PremarketSynthszrLayer } from "../premarket-synthszr-layer"
import { KNOWN_COMPANIES, KNOWN_PREMARKET_COMPANIES } from "@/lib/data/companies"

// DOM processors
import { processMattesSyntheseText } from "@/lib/tiptap/dom-processors/synthese-text"
import { insertTakeBarometers, type TakeBarometerPortal } from "@/lib/tiptap/dom-processors/take-barometer"
import { TakeBarometer } from "./take-barometer"
import { SectionComments } from "./section-comments"
import { EureTakesSection } from "../comments/eure-takes-section"
import { injectProductLinks, appendProductVoteBlock, type ProductLinkData } from "@/lib/tiptap/dom-processors/product-links"
import { processNewsHeadings } from "@/lib/tiptap/dom-processors/news-headings"
import { processBundleLabels } from "@/lib/tiptap/dom-processors/bundle-label"
import { hideExplicitCompanyTags } from "@/lib/tiptap/dom-processors/company-tags"
import { sanitizeAllLinks } from "@/lib/tiptap/dom-processors/link-sanitizer"
import { insertTipPromoSlot } from "@/lib/tiptap/dom-processors/tip-promo-slot"
import { TipPromoBox } from "../tip-promo-box"
import type { TipPromo } from "@/lib/tip-promos/types"

// Sub-components
import { SynthszrRatingLink } from "./synthszr-rating-link"
import { PremarketRatingLink } from "./premarket-rating-link"
import { ArticleThumbnailPortal } from "./article-thumbnail"

// Types
import type { TiptapRendererProps, PublicPortal, PremarketPortal } from "./types"
import type { ArticleThumbnail, ThumbnailPortal } from "@/lib/tiptap/dom-processors/news-headings"
import { scrollBehavior } from '@/lib/ui/reduced-motion'

/**
 * Meldet „das gerenderte DOM steht" — mit setTimeout als Netz unter dem
 * requestAnimationFrame.
 *
 * BEFUND 2026-08-10 (an Prod gemessen): In einem Tab, der beim Laden nicht
 * sichtbar ist (`document.visibilityState === 'hidden'`), feuert rAF GAR NICHT —
 * der Callback bleibt ausstehend, `setTimeout` laeuft dagegen normal weiter.
 * Dann blieb `editorReady` false, und damit fiel alles aus, was daran haengt:
 * Take-Barometer, Kommentar-Bloecke, Produktlinks, Tip-Promo — und der
 * SSR-Fallback wurde nicht entfernt, der Artikel stand doppelt im DOM. Die Seite
 * sah dabei voellig normal aus und war trotzdem komplett tot (gemessen: 6 Takes
 * im Editor + 6 im Fallback, 0 Barometer).
 *
 * Das ist kein Laborfall: Link im Hintergrund-Tab geoeffnet, App-Wechsel
 * waehrend des Ladens, iOS Low Power Mode, Rueckkehr aus dem bfcache. iOS Safari
 * drosselt aggressiver als Desktop-Chrome — von dort kam die Meldung
 * („Klick auf Thumbs zeigt keine Reaktion").
 *
 * Wer zuerst kommt, gewinnt; `setReady(true)` ist idempotent. Steht das DOM
 * wider Erwarten noch nicht, greift der hasContent-Retry im Verarbeitungs-Effekt.
 */
function markEditorReady(setReady: (ready: boolean) => void) {
  requestAnimationFrame(() => setReady(true))
  setTimeout(() => setReady(true), 100)
}

export function TiptapRenderer({ content, postId, queueItemIds, originalContent, ssrFallbackId, locale = 'de', postSource = 'generated_posts' }: TiptapRendererProps) {
  /**
   * Typografische Anfuehrungszeichen VOR dem Setzen ins Dokument.
   *
   * Hier statt im DOM: der Walk laeuft ueber Textknoten, und im gerenderten DOM
   * stuende ein `"` auch in Attributen. Der SSR-Pfad
   * (lib/tiptap/render-static-html.ts) macht dasselbe an derselben Stelle — beide
   * Renderer muessen dieselbe Antwort geben, sonst springt der Text bei der
   * Hydration.
   *
   * useMemo, weil der Walk das ganze Dokument kopiert: ohne ihn liefe er bei
   * jedem Render, und der Vergleich in setContent unten wuerde jedes Mal ein
   * neues Objekt sehen.
   */
  const typedContent = useMemo(
    () => applyTypographicQuotes(content, locale) as typeof content,
    [content, locale],
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const searchParams = useSearchParams()
  const [ratingPortals, setRatingPortals] = useState<PublicPortal[]>([])
  const [premarketRatingPortals, setPremarketRatingPortals] = useState<PremarketPortal[]>([])
  const [articleThumbnails, setArticleThumbnails] = useState<ArticleThumbnail[]>([])
  const [thumbnailPortals, setThumbnailPortals] = useState<ThumbnailPortal[]>([])
  const [takeBarometerPortals, setTakeBarometerPortals] = useState<TakeBarometerPortal[]>([])
  const [sectionCommentPortals, setSectionCommentPortals] = useState<TakeBarometerPortal[]>([])
  // Aggregat aller Takes des Artikels — EIN Fetch, verteilt auf die Widgets.
  const [takeCounts, setTakeCounts] = useState<Record<string, { agree: number; disagree: number }>>({})
  const [tipPromo, setTipPromo] = useState<TipPromo | null>(null)
  const [tipPromoSlot, setTipPromoSlot] = useState<HTMLElement | null>(null)

  // Barometer-Aggregate laden, sobald Widgets im DOM stehen. Ein Request für
  // alle Takes des Artikels statt einem je Widget.
  useEffect(() => {
    if (!postId || takeBarometerPortals.length === 0) return
    let cancelled = false
    fetch(`/api/take-feedback?source=${postSource}&postId=${postId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.sections) setTakeCounts(data.sections)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [postId, postSource, takeBarometerPortals.length])

  // Auto-open dialog state from URL params (for newsletter links)
  const [autoOpenStock, setAutoOpenStock] = useState<string | null>(null)
  const [autoOpenPremarket, setAutoOpenPremarket] = useState<string | null>(null)

  // Device pixel ratio for 1:1 thumbnail rendering (Retina optimization)
  const [devicePixelRatio, setDevicePixelRatio] = useState(1)

  // Track if mounted (for safe document.body portal usage)
  const [isMounted, setIsMounted] = useState(false)

  // Track companies that have already been triggered for generation (prevents infinite loops)
  const generationTriggeredRef = useRef<Set<string>>(new Set())

  // Chart-Produkte (Name → Slug) für die Produkt-Verlinkung im Fließtext
  const [productLinks, setProductLinks] = useState<ProductLinkData>(new Map())

  useEffect(() => {
    setIsMounted(true)
    setDevicePixelRatio(window.devicePixelRatio || 1)
  }, [])

  // Chart-Produkte laden (für Produkt-Links im Text)
  useEffect(() => {
    let cancelled = false
    fetch('/api/rankings/products')
      .then((r) => (r.ok ? r.json() : { products: [] }))
      .then((data: { products?: Array<{ name: string; slug: string; score: number; rank: number | null; spark: number[]; trend: 'up' | 'down' | 'flat' }> }) => {
        if (cancelled || !data?.products?.length) return
        setProductLinks(new Map(data.products.map((p) => [p.name.toLowerCase(), { displayName: p.name, slug: p.slug, score: p.score, rank: p.rank, spark: p.spark, trend: p.trend }])))
      })
      .catch(() => { /* silent — Produkt-Links sind nicht essenziell */ })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    const seg = typeof window !== 'undefined' ? (window.location.pathname.split('/')[1] || 'de') : 'de'
    const locale = /^[a-z]{2,3}$/.test(seg) ? seg : 'de'
    fetch(`/api/tip-promos/active?locale=${encodeURIComponent(locale)}`)
      .then(r => r.ok ? r.json() : { promo: null })
      .then(data => { if (!cancelled && data?.promo) setTipPromo(data.promo) })
      .catch(() => { /* silent — tip-promo is non-essential */ })
    return () => { cancelled = true }
  }, [])

  // Fetch article thumbnails when postId is provided
  useEffect(() => {
    if (!postId) return

    async function fetchThumbnails() {
      try {
        const response = await fetch(`/api/generate-article-thumbnails?postId=${postId}`)
        if (response.ok) {
          const data = await response.json()
          setArticleThumbnails(data.thumbnails || [])
        }
      } catch (error) {
        console.error('[TiptapRenderer] Failed to fetch article thumbnails:', error)
      }
    }

    fetchThumbnails()
  }, [postId])

  // Read URL params to auto-open dialogs (from newsletter email links)
  useEffect(() => {
    const stockParam = searchParams.get('stock')
    const premarketParam = searchParams.get('premarket')

    if (stockParam) {
      const matchedCompany = Object.entries(KNOWN_COMPANIES).find(
        ([displayName]) => displayName.toLowerCase() === stockParam.toLowerCase()
      )
      if (matchedCompany) {
        setAutoOpenStock(matchedCompany[1])
      }
    }

    if (premarketParam) {
      const matchedCompany = Object.entries(KNOWN_PREMARKET_COMPANIES).find(
        ([displayName]) => displayName.toLowerCase() === premarketParam.toLowerCase()
      )
      if (matchedCompany) {
        setAutoOpenPremarket(matchedCompany[1])
      }
    }
  }, [searchParams])

  // Track when editor content is ready in DOM
  const [editorReady, setEditorReady] = useState(false)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        link: false,
      }),
      HeadingWithQueueId.configure({
        levels: [1, 2, 3, 4, 5, 6],
      }),
      Link.configure({
        openOnClick: true,
        HTMLAttributes: {
          class: 'text-foreground underline hover:text-foreground/70',
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
      GlossaryLinkMark.configure({ lang: locale }),
    ],
    content: typedContent,
    editable: false,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "prose prose-neutral max-w-none font-serif text-base md:text-sm leading-relaxed tiptap-content",
      },
    },
    onCreate: () => {
      markEditorReady(setEditorReady)
    },
  })

  // Update content when prop changes
  useEffect(() => {
    if (editor && content) {
      const currentContent = JSON.stringify(editor.getJSON())
      const newContent = JSON.stringify(typedContent)
      if (currentContent !== newContent) {
        setEditorReady(false)
        editor.commands.setContent(typedContent)
        // Gleiches Netz wie in onCreate: rAF allein haengt in versteckten Tabs.
        markEditorReady(setEditorReady)
      }
    }
  }, [editor, typedContent])

  // SSR-Fallback (statisches Server-HTML aus PostContentView) entfernen,
  // sobald der interaktive Editor mit Inhalt steht — sonst stünde der
  // Artikel doppelt im DOM.
  useEffect(() => {
    if (!editorReady || !ssrFallbackId) return
    // Nur entfernen, wenn der Editor wirklich Inhalt gerendert hat (der
    // Processing-Effect unten togglet editorReady bei leerem DOM erneut).
    const hasContent = containerRef.current?.querySelector('.ProseMirror')?.textContent?.trim()
    if (!hasContent) return
    document.getElementById(ssrFallbackId)?.remove()
  }, [editorReady, ssrFallbackId])

  // Callback for rating-links processor to re-trigger processing after background generation
  const handleRefreshNeeded = useCallback(() => {
    if (!containerRef.current) return

    const runProcessing = async () => {
      processMattesSyntheseText(containerRef.current!)
      hideExplicitCompanyTags(containerRef.current!)
      injectProductLinks(containerRef.current!, productLinks)
      appendProductVoteBlock(containerRef.current!, productLinks)
    }

    runProcessing()
  }, [originalContent, productLinks])

  // Process content after editor is ready
  useEffect(() => {
    if (!editorReady || !containerRef.current) return

    // Verify DOM has actual content before processing (prevents race condition)
    const hasContent = containerRef.current.querySelector('.ProseMirror')?.textContent?.trim()
    if (!hasContent) {
      const retryId = setTimeout(() => setEditorReady(false), 50)
      const resetId = setTimeout(() => setEditorReady(true), 150)
      return () => {
        clearTimeout(retryId)
        clearTimeout(resetId)
      }
    }

    const processContent = async () => {
      const container = containerRef.current!

      // 1. Sanitize all outbound link hrefs
      sanitizeAllLinks(container)

      // 1b. Process news headings first (favicons, source links, thumbnails).
      // Thumbnail-Idempotenz läuft jetzt über ein dataset-Flag am H2, nicht über
      // previousElementSibling — deshalb darf das Bündel-Badge (nächster Schritt)
      // zwischen Thumbnail und Überschrift sitzen.
      const newThumbnailPortals = processNewsHeadings(container, articleThumbnails, queueItemIds)

      // 2. Bundle labels ("Thema des Tages" / "Nachlese") — NACH den Thumbnails,
      // damit das Badge direkt über der Headline und unter dem Thumbnail landet.
      processBundleLabels(container, locale)
      if (newThumbnailPortals.length > 0) {
        setThumbnailPortals(newThumbnailPortals)
      }

      // 3. Style Synthszr Take markers
      processMattesSyntheseText(container)

      // 3b. Take-Barometer (inline) UND Kommentar-Block (darunter) je Take —
      // NACH dem Styling (3.), damit die Take-Absätze markiert sind; idempotent.
      // Nur mit postId: ohne sie gibt es kein Vote-/Kommentar-Ziel.
      if (postId) {
        const { barometers, sectionComments } = insertTakeBarometers(container)
        if (barometers.length > 0) setTakeBarometerPortals(barometers)
        if (sectionComments.length > 0) setSectionCommentPortals(sectionComments)
      }

      // 4. {Company}-Tags ausblenden
      hideExplicitCompanyTags(container)

      // 5. Produkt-Links im Fließtext (zu den Charts), NACH dem Ausblenden der {Company}-Tags
      injectProductLinks(container, productLinks)

      // 6. Produkt-Vote-Block (genannte Produkte + Momentum-Pills) je Synthszr Take
      appendProductVoteBlock(container, productLinks)

      // 7. Insert placeholder slot before the first Synthszr Take for the tip-promo box
      const slot = insertTipPromoSlot(container)
      setTipPromoSlot(slot)

      // 6. Scroll to anchor if URL has hash
      const hash = window.location.hash
      if (hash && hash.length > 1) {
        try {
          const targetId = decodeURIComponent(hash.slice(1))
          const element = targetId ? document.getElementById(targetId) : null
          if (element) {
            element.scrollIntoView({ behavior: scrollBehavior() })
          }
        } catch {
          // Ignore malformed URI components in hash
        }
      }
    }

    processContent()
  }, [editorReady, content, articleThumbnails, queueItemIds, originalContent, handleRefreshNeeded, productLinks, locale])

  if (!editor) {
    return null
  }

  return (
    <div ref={containerRef}>
      <EditorContent editor={editor} />

      {/* Schreib-Overlay fuer „Eure Takes".
       *
       * GEHOERT HIERHER, nicht in die Seite: das Barometer oeffnet den Layer per
       * `synthszr:comment-ref`-Event, und ein Event ohne Zuhoerer verpufft
       * lautlos. Frueher stand der Host allein in der Artikel-Detailseite —
       * auf der STARTSEITE rendert <FeaturedArticle> denselben Artikel samt
       * postId (also samt Barometer), aber ohne Host. Dort zaehlte der
       * Daumen-Klick brav die Stimme, und der Layer ging nie auf; dasselbe galt
       * fuer „Deinen Take dazu schreiben" (Betreiber-Befund 2026-08-10).
       *
       * An den Renderer gebunden, kann keine Seite ihn mehr vergessen: wer
       * Barometer rendert, bekommt den Host automatisch mit. Genau EIN Host je
       * Renderer — deshalb ist er aus der Detailseite entfernt, zwei Hosts
       * haetten zwei Listener und damit zwei uebereinanderliegende Layer. */}
      {postId && <EureTakesSection postSource={postSource} postId={postId} locale={locale} />}

      {/* Take-Barometer unter jedem Synthszr Take */}
      {postId && takeBarometerPortals.map((portal, i) =>
        createPortal(
          <TakeBarometer
            postSource={postSource}
            postId={postId}
            anchor={portal.anchor}
            headline={portal.headline}
            initialCounts={takeCounts[portal.anchor]}
            locale={locale}
          />,
          portal.element,
          // Index im Key: zwei Takes im selben Abschnitt teilen sich die
          // queueItemId als anchor — ohne den Index kollidierten die React-Keys.
          // Der anchor bleibt der Vote-Bindungsschlüssel (Votes je Abschnitt).
          `take-barometer-${portal.anchor}-${i}`
        )
      )}

      {/* „Eure Takes" direkt unter dem jeweiligen Take-Abschnitt */}
      {postId && sectionCommentPortals.map((portal, i) =>
        createPortal(
          <SectionComments
            postSource={postSource}
            postId={postId}
            anchor={portal.anchor}
            locale={locale}
          />,
          portal.element,
          `section-comments-${portal.anchor}-${i}`
        )
      )}

      {/* Public company rating portals */}
      {ratingPortals.map((portal, index) =>
        createPortal(
          <SynthszrRatingLink
            company={portal.company}
            displayName={portal.displayName}
            rating={portal.rating}
            ticker={portal.ticker}
            changePercent={portal.changePercent}
            direction={portal.direction}
            isFirst={portal.isFirst}
          />,
          portal.element,
          `rating-${index}`
        )
      )}

      {/* Premarket company rating portals */}
      {premarketRatingPortals.map((portal, index) =>
        createPortal(
          <PremarketRatingLink
            company={portal.company}
            displayName={portal.displayName}
            rating={portal.rating}
            isFirst={portal.isFirst}
            isin={portal.isin}
          />,
          portal.element,
          `premarket-rating-${index}`
        )
      )}

      {/* Tip-of-the-day promo box, mounted via portal into the slot
          inserted before the first Synthszr Take. */}
      {tipPromo && tipPromoSlot && createPortal(
        <TipPromoBox promo={tipPromo as TipPromo} inline />,
        tipPromoSlot,
        `tip-promo-${tipPromo.id}`
      )}

      {/* Article thumbnails (circular with vote-colored backgrounds) */}
      {thumbnailPortals.map((portal, index) =>
        createPortal(
          <ArticleThumbnailPortal
            portal={portal}
            productLinks={productLinks}
            devicePixelRatio={devicePixelRatio}
          />,
          portal.element,
          `thumbnail-${index}`
        )
      )}

      {/* Auto-open dialogs from URL params (newsletter email links) */}
      {isMounted && autoOpenStock && createPortal(
        <StockSynthszrLayer
          company={autoOpenStock}
          onClose={() => setAutoOpenStock(null)}
        />,
        document.body
      )}
      {isMounted && autoOpenPremarket && createPortal(
        <PremarketSynthszrLayer
          company={autoOpenPremarket}
          onClose={() => setAutoOpenPremarket(null)}
        />,
        document.body
      )}
    </div>
  )
}
