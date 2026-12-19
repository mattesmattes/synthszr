import { applyTypographicQuotes } from '@/lib/typography/quotes'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import { sanitizeAdminHtml } from '@/lib/security/sanitize-html'
import { SITE_URL } from '@/lib/seo/site'
import { stripLexTags } from '@/lib/glossary/mentions'
import { bundleLabel, isBundleType } from '@/lib/i18n/bundle-labels'

export interface TiptapNode {
  type: string
  content?: TiptapNode[]
  text?: string
  marks?: Array<{ type: string; attrs?: Record<string, string> }>
  attrs?: Record<string, string | number>
}

export interface TiptapDoc {
  type: string
  content?: TiptapNode[]
}

export const GLOSSARY_LINK_STYLE =
  'color: inherit; text-decoration: none; border-bottom: 1px dotted #9a9a9a; padding-bottom: 1px;'

export function glossaryLangFor(locale: string): string {
  return locale === 'de' ? 'de' : 'en'
}

export function absolutizeHref(href: string, locale: string = 'de'): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  const fixed = href.replace(/^\/[a-z]{2,3}\/glossary\//i, `/${glossaryLangFor(locale)}/glossary/`)
  return `${SITE_URL}${fixed}`
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as const)[c]!)
}

export function escapeAttr(s: string): string {
  return escapeHtml(s)
}

export function sanitizeHtmlForEmail(s: string): string {
  return sanitizeAdminHtml(s)
}

export function stripExplicitCompanyTags(text: string): string {
  const withoutLexTags = stripLexTags(text)
  return withoutLexTags.replace(/\{([^}]+)\}/g, '').replace(/\s{2,}/g, ' ')
}

export function stripLexFragments(doc: TiptapDoc): TiptapDoc {
  let offen = false

  const walk = (node: TiptapNode): TiptapNode => {
    if (typeof node.text === 'string') {
      let text = node.text
      text = text.replace(/\{lex:([^{}]+)\}/g, '$1')
      if (offen) {
        const idx = text.indexOf('}')
        if (idx !== -1) {
          text = text.slice(0, idx) + text.slice(idx + 1)
          offen = false
        }
      }
      if (/\{lex:\s*$/.test(text)) {
        text = text.replace(/\{lex:\s*$/, '')
        offen = true
      }
      return { ...node, text }
    }
    if (Array.isArray(node.content)) {
      return { ...node, content: node.content.map(walk) }
    }
    return node
  }

  return { ...doc, content: (doc.content ?? []).map(walk) }
}

export function barometerHtml(
  node: TiptapNode,
  anchor: string | null,
  slug: string | undefined,
  locale?: string,
  force: boolean = false,
): string {
  if (node.type !== 'paragraph' || !anchor || !slug) return ''
  if (!force && !/synthszr (take|contra|update):?/i.test(extractTextFromNode(node))) return ''

  const lang = locale || 'de'
  const link = (v: 'agree' | 'disagree') =>
    `${SITE_URL}/api/newsletter-vote?v=${v}&s=${encodeURIComponent(anchor)}` +
    `&slug=${encodeURIComponent(slug)}&l=${encodeURIComponent(lang)}&ct={{COMMENT_TOKEN}}`

  const stil = 'text-decoration: none; white-space: nowrap;'
  const de = lang === 'de'
  return ` <a href="${link('agree')}" style="${stil}" title="${de ? 'Sehe ich auch so' : 'Agree'}">👍</a>` +
    ` <a href="${link('disagree')}" style="${stil}" title="${de ? 'Sehe ich anders' : 'Disagree'}">👎</a>`
}

export function extractTextFromNode(node: TiptapNode): string {
  if (node.type === 'text') {
    return node.text || ''
  }
  if (node.content) {
    const parts: string[] = []
    for (let i = 0; i < node.content.length; i++) {
      const childNode = node.content[i]
      const text = extractTextFromNode(childNode)

      if (i > 0 && childNode.type === 'text' && node.content[i - 1].type === 'text') {
        const prevNode = node.content[i - 1]
        const prevMarks = JSON.stringify(prevNode.marks || [])
        const currMarks = JSON.stringify(childNode.marks || [])

        if (prevMarks !== currMarks) {
          const prevText = prevNode.text || ''
          const currText = childNode.text || ''
          const lastChar = prevText.slice(-1)
          const firstChar = currText.slice(0, 1)

          const needsNoSpace = /[\s.,;:!?\-–—()\[\]{}'"„"«»]/.test(lastChar) ||
                              /[\s.,;:!?\-–—()\[\]{}'"„"«»]/.test(firstChar)

          if (!needsNoSpace && lastChar && firstChar) {
            parts.push(' ')
          }
        }
      }

      parts.push(text)
    }
    return parts.join('')
  }
  return ''
}

const ABBREVIATIONS = new Set([
  'vs', 'z.b', 'd.h', 'u.a', 'etc', 'inc', 'corp', 'ltd', 'co',
  'dr', 'mr', 'mrs', 'ms', 'prof', 'ca', 'bzw', 'usw', 'ggf',
  'evtl', 'max', 'min', 'nr', 'mrd', 'mio', 'bsp', 'vgl', 'sog',
  'zzgl', 'inkl', 'exkl', 'ca', 'rd', 'u.v.m', 'o.ä', 's', 'abs',
])

function isAbbreviationDot(text: string, dotIndex: number): boolean {
  const beforeDot = text.slice(0, dotIndex)
  const wordMatch = beforeDot.match(/(\S+)$/)
  if (!wordMatch) return false

  const word = wordMatch[1].toLowerCase()
  if (ABBREVIATIONS.has(word)) return true
  if (word.length === 1) return true
  if (/\.[a-zäöü]$/i.test(word)) return true
  return false
}

function applyMarks(
  text: string,
  marks?: Array<{ type: string; attrs?: Record<string, string> }>,
  highlight?: boolean,
  lang: string = 'de',
): string {
  let result = text

  if (marks) {
    for (const mark of marks) {
      switch (mark.type) {
        case 'bold':
          if (/synthszr (take|contra|update):?/i.test(result)) {
            result = `<strong style="background-color: #FFFF00; padding: 2px 6px; font-size: 13px; text-transform: uppercase;">${result}</strong>`
          } else {
            result = `<strong>${result}</strong>`
          }
          break
        case 'italic':
          result = `<em>${result}</em>`
          break
        case 'link': {
          const rawHref = mark.attrs?.href || '#'
          const cleanHref =
            rawHref.startsWith('#') || (rawHref.startsWith('/') && !rawHref.startsWith('//'))
              ? rawHref
              : sanitizeUrl(rawHref) || '#'
          result = `<a href="${escapeAttr(absolutizeHref(cleanHref, lang))}">${result}</a>`
          break
        }
        case 'glossaryLink': {
          const slug = mark.attrs?.slug
          if (!slug) break
          result = `<a href="${SITE_URL}/${glossaryLangFor(lang)}/glossary/${escapeAttr(encodeURIComponent(slug))}" style="${GLOSSARY_LINK_STYLE}">${result}</a>`
          break
        }
      }
    }
  }

  if (highlight) {
    result = `<span style="background-color: #FFFF00; padding: 2px 4px;">${result}</span>`
  }

  return result
}

export function renderContentWithLastSentenceHighlight(content?: TiptapNode[], lang: string = 'de'): string {
  if (!content) return ''

  interface TextSegment {
    nodeIndex: number
    text: string
    charStart: number
    charEnd: number
    isImplicitSpace: boolean
  }

  const segments: TextSegment[] = []
  let charPos = 0

  for (let i = 0; i < content.length; i++) {
    const node = content[i]
    if (node.type !== 'text') continue

    if (i > 0 && content[i - 1].type === 'text') {
      const prevNode = content[i - 1]
      const prevMarks = JSON.stringify(prevNode.marks || [])
      const currMarks = JSON.stringify(node.marks || [])

      if (prevMarks !== currMarks) {
        const prevText = prevNode.text || ''
        const currText = node.text || ''
        const lastChar = prevText.slice(-1)
        const firstChar = currText.slice(0, 1)

        const needsNoSpace = /[\s.,;:!?\-–—()\[\]{}'"„"«»]/.test(lastChar) ||
                            /[\s.,;:!?\-–—()\[\]{}'"„"«»]/.test(firstChar)

        if (!needsNoSpace && lastChar && firstChar) {
          segments.push({ nodeIndex: -1, text: ' ', charStart: charPos, charEnd: charPos + 1, isImplicitSpace: true })
          charPos += 1
        }
      }
    }

    const text = node.text || ''
    segments.push({ nodeIndex: i, text, charStart: charPos, charEnd: charPos + text.length, isImplicitSpace: false })
    charPos += text.length
  }

  const plainText = segments.map(s => s.text).join('')
  let lastSentenceStart = 0

  const potentialEndRegex = /[.!?]\s+(?=[A-ZÄÖÜ])/g
  let match
  while ((match = potentialEndRegex.exec(plainText)) !== null) {
    const punctuation = plainText[match.index]
    if (punctuation === '.' && isAbbreviationDot(plainText, match.index)) {
      continue
    }
    lastSentenceStart = match.index + match[0].length
  }

  if (lastSentenceStart === 0) {
    const synthszrMatch = plainText.match(/synthszr (?:take|contra|update):?\s*/i)
    if (synthszrMatch) {
      lastSentenceStart = synthszrMatch.index! + synthszrMatch[0].length
      if (!plainText.slice(lastSentenceStart).trim()) {
        return renderContent(content, lang)
      }
    } else {
      return renderContent(content, lang)
    }
  }

  const renderedParts: string[] = []

  for (let i = 0; i < content.length; i++) {
    const node = content[i]
    if (node.type !== 'text') continue

    const seg = segments.find(s => s.nodeIndex === i)
    if (!seg) continue

    const implicitSpace = segments.find(s => s.isImplicitSpace && s.charEnd === seg.charStart)
    if (implicitSpace) {
      if (implicitSpace.charStart >= lastSentenceStart) {
        renderedParts.push('<span style="background-color: #FFFF00; padding: 2px 0;"> </span>')
      } else {
        renderedParts.push(' ')
      }
    }

    let text = node.text || ''
    text = stripExplicitCompanyTags(text)
    text = escapeHtml(text)

    const nodeInHighlight = seg.charEnd > lastSentenceStart && seg.charStart < charPos
    const highlightStartInNode = Math.max(0, lastSentenceStart - seg.charStart)

    const synthszrPattern = /(Synthszr (?:Take|Contra|Update):?)/gi
    const hasBoldMark = node.marks?.some(m => m.type === 'bold')

    if (!hasBoldMark && synthszrPattern.test(text)) {
      text = text.replace(synthszrPattern, '<strong style="background-color: #FFFF00; padding: 2px 6px; font-size: 13px; text-transform: uppercase;">$1</strong>')
    }

    if (nodeInHighlight && highlightStartInNode === 0) {
      renderedParts.push(applyMarks(text, node.marks, true, lang))
    } else if (nodeInHighlight && highlightStartInNode > 0) {
      const rawText = node.text || ''
      const beforeText = escapeHtml(stripExplicitCompanyTags(rawText.slice(0, highlightStartInNode)))
      const afterText = escapeHtml(stripExplicitCompanyTags(rawText.slice(highlightStartInNode)))

      let styledBefore = beforeText
      if (!hasBoldMark && /synthszr (?:take|contra|update):?/i.test(styledBefore)) {
        styledBefore = styledBefore.replace(/(Synthszr (?:Take|Contra|Update):?)/gi,
          '<strong style="background-color: #FFFF00; padding: 2px 6px; font-size: 13px; text-transform: uppercase;">$1</strong>')
      }

      renderedParts.push(applyMarks(styledBefore, node.marks, false, lang))
      renderedParts.push(applyMarks(afterText, node.marks, true, lang))
    } else {
      renderedParts.push(applyMarks(text, node.marks, false, lang))
    }
  }

  return renderedParts.join('')
}

export function convertNodeToHtml(node: TiptapNode, locale: string = 'de'): string {
  switch (node.type) {
    case 'paragraph': {
      const textContent = extractTextFromNode(node)
      if (/synthszr (take|contra|update):?/i.test(textContent)) {
        const content = renderContentWithLastSentenceHighlight(node.content, locale)
        return `<p>${content}</p>`
      }
      return `<p>${renderContent(node.content, locale)}</p>`
    }
    case 'heading': {
      const rawLevel = Number(node.attrs?.level)
      const level = Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 6 ? rawLevel : 2
      const headingSizes: Record<number, string> = {
        1: '34px',
        2: '28px',
        3: '24px',
        4: '20px',
        5: '18px',
        6: '16px',
      }
      const fontSize = headingSizes[level] || '22px'
      let headingHtml = renderContent(node.content, locale)

      const rawSrcUrl = node.attrs?.sourceUrl as string | undefined
      const safeSrcUrl = rawSrcUrl ? sanitizeUrl(rawSrcUrl) : null
      const favDomain = node.attrs?.faviconDomain as string | undefined
      if (safeSrcUrl && favDomain) {
        const favicon = `<img src="https://www.google.com/s2/favicons?domain=${escapeAttr(encodeURIComponent(favDomain))}&sz=32" alt="" width="16" height="16" style="vertical-align: middle; margin-right: 6px; opacity: 0.7;" />`
        headingHtml = `${favicon}<a href="${escapeAttr(safeSrcUrl)}" style="color: inherit; text-decoration: none;">${headingHtml}</a>`
      }

      const bundleType = node.attrs?.bundleType as string | undefined
      const hasBundleBadge = isBundleType(bundleType)
      const badgeHtml = hasBundleBadge
        ? `<div style="display:inline-block;background-color:rgba(0,0,0,0.06);border-radius:3px;padding:2px 7px;font-family:'Space Mono',ui-monospace,SFMono-Regular,monospace;font-size:10px;font-weight:700;line-height:1.25;letter-spacing:0.09em;text-transform:uppercase;color:#3f3f46;white-space:nowrap;margin:16px 0 6px 0;">${escapeHtml(bundleLabel(bundleType, locale))}</div><br/>`
        : ''
      const headingTopMargin = hasBundleBadge ? '0' : '16px'

      return `${badgeHtml}<h${level} style="font-size: ${fontSize}; margin: ${headingTopMargin} 0 8px 0;">${headingHtml}</h${level}>`
    }
    case 'bulletList':
      return `<ul>${node.content?.map(li => `<li>${renderContent(li.content?.[0]?.content, locale)}</li>`).join('')}</ul>`
    case 'orderedList':
      return `<ol>${node.content?.map(li => `<li>${renderContent(li.content?.[0]?.content, locale)}</li>`).join('')}</ol>`
    case 'blockquote':
      return `<blockquote>${renderContent(node.content, locale)}</blockquote>`
    case 'horizontalRule':
      return '<hr />'
    default:
      return renderContent(node.content, locale)
  }
}

export function convertTiptapToHtml(doc: TiptapDoc, locale: string = 'de'): string {
  if (!doc.content) return ''
  const typed = applyTypographicQuotes(stripLexFragments(doc), locale) as TiptapDoc
  if (!typed.content) return ''
  return typed.content.map(node => convertNodeToHtml(node, locale)).join('\n')
}

export function renderContent(content?: TiptapNode[], lang: string = 'de'): string {
  if (!content) return ''

  const renderedParts: string[] = []

  for (let i = 0; i < content.length; i++) {
    const node = content[i]

    if (node.type === 'text') {
      let text = node.text || ''
      text = stripExplicitCompanyTags(text)
      text = escapeHtml(text)

      const synthszrPattern = /(Synthszr (?:Take|Contra|Update):?)/gi
      const hasBoldMark = node.marks?.some(m => m.type === 'bold')

      if (!hasBoldMark && synthszrPattern.test(text)) {
        text = text.replace(synthszrPattern, '<strong style="background-color: #FFFF00; padding: 2px 6px; font-size: 13px; text-transform: uppercase;">$1</strong>')
      }

      if (node.marks) {
        for (const mark of node.marks) {
          switch (mark.type) {
            case 'bold':
              if (/synthszr (take|contra|update):?/i.test(text)) {
                text = `<strong style="background-color: #FFFF00; padding: 2px 6px; font-size: 13px; text-transform: uppercase;">${text}</strong>`
              } else {
                text = `<strong>${text}</strong>`
              }
              break
            case 'italic':
              text = `<em>${text}</em>`
              break
            case 'link': {
              const rawHref = mark.attrs?.href || '#'
              const cleanHref =
                rawHref.startsWith('#') || (rawHref.startsWith('/') && !rawHref.startsWith('//'))
                  ? rawHref
                  : sanitizeUrl(rawHref) || '#'
              text = `<a href="${escapeAttr(absolutizeHref(cleanHref, lang))}">${text}</a>`
              break
            }
            case 'glossaryLink': {
              const slug = mark.attrs?.slug
              if (!slug) break
              text = `<a href="${SITE_URL}/${glossaryLangFor(lang)}/glossary/${escapeAttr(encodeURIComponent(slug))}" style="${GLOSSARY_LINK_STYLE}">${text}</a>`
              break
            }
          }
        }
      }

      if (i > 0 && renderedParts.length > 0) {
        const prevNode = content[i - 1]
        const prevText = prevNode.text || ''
        const currentRawText = node.text || ''

        const prevMarks = JSON.stringify(prevNode.marks || [])
        const currMarks = JSON.stringify(node.marks || [])
        const isMarkTransition = prevMarks !== currMarks

        if (isMarkTransition) {
          const lastCharOfPrev = prevText.slice(-1)
          const firstCharOfCurr = currentRawText.slice(0, 1)

          const needsNoSpace = /[\s.,;:!?\-–—()\[\]{}'"„"«»]/.test(lastCharOfPrev) ||
                              /[\s.,;:!?\-–—()\[\]{}'"„"«»]/.test(firstCharOfCurr)

          if (!needsNoSpace && lastCharOfPrev && firstCharOfCurr) {
            renderedParts.push(' ')
          }
        }
      }

      renderedParts.push(text)
    }
  }

  return renderedParts.join('')
}
