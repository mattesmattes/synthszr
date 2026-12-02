import { generateHTML } from '@tiptap/html'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import { HeadingWithQueueId } from '@/lib/tiptap/heading-with-queue-id'
import { GlossaryLinkMark } from '@/lib/tiptap/glossary-link-mark'
import { stripLexTags } from '@/lib/glossary/mentions'
import { applyTypographicQuotes } from '@/lib/typography/quotes'

const COMPANY_TAG_RE = /\{[^{}<>\n]{1,80}\}/g

/**
 * Only allows safe web/anchor protocols on rendered link marks so malformed
 * directives or stored payloads cannot inject javascript:/data:/vbscript: URLs.
 */
function isSafeHref(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('#')) return true
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

/**
 * Strips `{lex:...}` and `{Company}` directives from TipTap JSON text nodes ONLY
 * before `generateHTML(...)` runs. Running regex replacement on already-rendered
 * HTML would rewrite attribute values like `href="java{Foo}script:alert(1)"` into
 * executable `javascript:` URLs after TipTap validated them.
 */
function prepareTipTapJsonForStaticHtml(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(prepareTipTapJsonForStaticHtml)
  }
  if (!node || typeof node !== 'object') return node
  const record = node as Record<string, unknown>
  const copy: Record<string, unknown> = { ...record }

  if (typeof copy.text === 'string') {
    copy.text = stripLexTags(copy.text).replace(COMPANY_TAG_RE, '')
  }

  if (Array.isArray(copy.marks)) {
    copy.marks = copy.marks.filter((m) => {
      if (!m || typeof m !== 'object') return true
      const mark = m as Record<string, unknown>
      if (mark.type === 'link') {
        const attrs = mark.attrs as Record<string, unknown> | undefined
        return isSafeHref(attrs?.href)
      }
      return true
    })
  }

  if (Array.isArray(copy.content)) {
    copy.content = copy.content.map(prepareTipTapJsonForStaticHtml)
  }

  return copy
}

/**
 * Rendert TipTap-JSON serverseitig zu statischem HTML — der crawlbare
 * Fallback für den client-only TiptapRenderer. Die Extension-Liste MUSS
 * mit dem Client-Editor (components/tiptap-renderer/tiptap-renderer.tsx)
 * deckungsgleich sein, sonst wirft generateHTML bei unbekannten Node-Typen.
 * generateHTML kommt aus '@tiptap/html' (zeed-dom, node-fähig) — die
 * '@tiptap/core'-Variante braucht window und wirft im Server-Kontext.
 * {Company}- und {lex:...}-Direktiven werden VOR dem Rendern ausschließlich
 * auf Textknoten gestript (nicht nachträglich auf HTML-Attributen).
 * Fehler → leerer String, nie werfen.
 */
export function renderStaticArticleHtml(content: Record<string, unknown> | string, lang = 'de'): string {
  try {
    const parsed = typeof content === 'string' ? JSON.parse(content) : content
    if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) return ''
    // Direktiven und Link-Mark-Protokolle VOR dem HTML-Rendern bereinigen,
    // danach typografische Anführungszeichen ebenfalls nur auf Textknoten setzen.
    const prepared = prepareTipTapJsonForStaticHtml(parsed)
    const json = applyTypographicQuotes(prepared, lang)
    const html = generateHTML(json as Parameters<typeof generateHTML>[0], [
      StarterKit.configure({
        heading: false,
        link: false,
      }),
      HeadingWithQueueId.configure({
        levels: [1, 2, 3, 4, 5, 6],
      }),
      // Identisch zum Client-Editor konfiguriert; openOnClick ist ein reines
      // Editor-Plugin und hat auf generateHTML keinen Einfluss.
      Link.configure({
        openOnClick: false,
        HTMLAttributes: {
          class: 'text-foreground underline hover:text-foreground/70',
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
      // Ohne diesen Eintrag wirft generateHTML bei der glossaryLink-Mark, der
      // catch schluckt es, und der komplette Artikel fehlt im Prerender-HTML.
      GlossaryLinkMark.configure({ lang }),
    ])
    // zeed-dom-Serialisierungs-Artefakt auf Top-Level-Elementen entfernen
    return html.replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '')
  } catch {
    return ''
  }
}
