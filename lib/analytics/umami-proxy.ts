/**
 * Kopfzeilen für den Umami-Proxy.
 *
 * Tracker und Zählpunkt laufen über die eigene Domain (`/u/…`, Rewrites in
 * next.config.mjs). Für den Browser sind das Anfragen an die eigene Seite: Er
 * hängt die Cookies der Seite an und nennt im Referer die volle Adresse samt
 * allem hinter dem Fragezeichen. Ein Rewrite reicht beides an Umami weiter,
 * also auch die Admin-Sitzung, den Leser-Ausweis für Kommentare und die Token
 * aus Newsletter-Links.
 *
 * Umami bekommt deshalb, was es ohne den Proxy bekäme: keine Cookies und vom
 * Referer nur die Herkunft. So hält es der Browser bei fremden Adressen unter
 * der Referrer-Policy der Seite (`strict-origin-when-cross-origin`).
 */

/** Dieselben Pfade wie die Umami-Rewrites in next.config.mjs. */
export const UMAMI_PROXY_PATHS: readonly string[] = ['/u/script.js', '/u/api/send']

/** Rewrites unterscheiden Groß- und Kleinschreibung nicht: /U/SCRIPT.JS geht denselben Weg. */
export const isUmamiProxyPath = (pathname: string) => UMAMI_PROXY_PATHS.includes(pathname.toLowerCase())

export function umamiProxyHeaders(incoming: Headers): Headers {
  const headers = new Headers(incoming)
  headers.delete('cookie')

  const referer = headers.get('referer')
  if (referer) {
    let origin = 'null'
    try {
      origin = new URL(referer).origin
    } catch {
      // unlesbar: fällt unten weg
    }
    if (origin === 'null') headers.delete('referer')
    else headers.set('referer', `${origin}/`)
  }
  return headers
}
