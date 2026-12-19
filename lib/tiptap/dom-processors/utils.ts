// Shared utility functions for TipTap DOM processors

export const SYNTHESE_PATTERNS = [
  /mattes synthese:?/gi,
  /mattes' synthese:?/gi,
  /synthszr take:?/gi,
  /synthszr contra:?/gi,
  /synthszr update:?/gi,
  /synthszr vote:?/gi,
  /synthszr meent:?/gi,        // NDS (Low German)
  /pohled synthszr:?/gi,       // Czech (actual translation)
  /synthszr říká:?/gi,         // Czech alternative
  /synthszr hodnocení:?/gi,    // Czech alternative
]

export function isInsideHeading(node: Node): boolean {
  let current: Node | null = node
  while (current) {
    if (current instanceof HTMLElement) {
      const tagName = current.tagName.toLowerCase()
      if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tagName)) {
        return true
      }
    }
    current = current.parentNode
  }
  return false
}

export const TAKE_MARKER_RE = /^\s*(Synthszr Take|Synthszr Update|Synthszr Contra|Mattes Synthese)\s*:/i

export interface LeitartikelSectionTarget {
  heading: HTMLElement
  targetParagraph: HTMLParagraphElement
  sectionText: string
  queueItemId: string | null
  headline: string
}

function cleanElementText(el: Node): string {
  if (el.nodeType === 3) return el.textContent ?? ''
  if (el.nodeType !== 1) return ''
  const element = el as Element
  if (element.classList.contains('synthszr-product-vote') || element.classList.contains('take-barometer-slot')) {
    return ''
  }
  let out = ''
  element.childNodes.forEach((child) => {
    out += cleanElementText(child)
  })
  return out
}

export function hasTakeMarkers(container: HTMLElement): boolean {
  if (container.querySelector('.mattes-synthese, .mattes-synthese-heading') !== null) {
    return true
  }
  const paragraphs = container.querySelectorAll('p')
  for (const p of Array.from(paragraphs)) {
    if (TAKE_MARKER_RE.test(p.textContent ?? '')) return true
  }
  return false
}

export function findLeitartikelSections(container: HTMLElement): LeitartikelSectionTarget[] {
  if (hasTakeMarkers(container)) return []

  const results: LeitartikelSectionTarget[] = []
  const h2s = container.querySelectorAll('h2')

  h2s.forEach((h2) => {
    const headline = (h2.textContent ?? '').trim()
    if (isSyntheseText(headline)) return

    const sectionTexts: string[] = []
    let lastParagraph: HTMLParagraphElement | null = null
    let el = h2.nextElementSibling

    while (el && !/^H[1-2]$/.test(el.tagName)) {
      if (el.tagName === 'P') {
        const text = cleanElementText(el).trim()
        if (text) {
          sectionTexts.push(text)
          if (!text.startsWith('Update-Quellen:')) {
            lastParagraph = el as HTMLParagraphElement
          }
        }
      }
      el = el.nextElementSibling
    }

    if (lastParagraph) {
      results.push({
        heading: h2 as HTMLElement,
        targetParagraph: lastParagraph,
        sectionText: [headline, ...sectionTexts].join(' '),
        queueItemId: h2.getAttribute('data-queue-item-id'),
        headline,
      })
    }
  })

  return results
}

export function isSyntheseText(text: string): boolean {
  const lower = text.toLowerCase()
  return lower.includes('mattes synthese') ||
         lower.includes("mattes' synthese") ||
         lower.includes('synthszr take') ||
         lower.includes('synthszr contra') ||
         lower.includes('synthszr update') ||
         lower.includes('synthszr vote') ||
         lower.includes('synthszr meent') ||       // NDS
         lower.includes('pohled synthszr') ||      // Czech
         lower.includes('synthszr říká') ||        // Czech alternative
         lower.includes('synthszr hodnocení')      // Czech alternative
}
