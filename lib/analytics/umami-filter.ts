/**
 * Filter für alles, was der Umami-Tracker verschickt (`data-before-send`).
 *
 * Von der Adresse einer Seite sieht Umami nur noch den Pfad und die
 * Kampagnenetiketten (`utm_*`). Alles andere bleibt im Browser: Zugangstoken
 * aus Newsletter-Links (`?token=`, `?ct=`), Empfehlungscodes (`?ref=`),
 * Klick-Kennungen der Werbenetzwerke (`gclid`, `fbclid` …), Suchbegriffe und
 * der Teil hinter der Raute.
 *
 * Erlaubt wird, was bekannt ist, nicht verboten, was auffällt: Ein Parameter,
 * den morgen jemand einführt, fällt weg, ohne dass ihn hier jemand nachträgt.
 * Lässt sich eine Adresse nicht lesen, endet sie am ersten `?` oder `#`.
 *
 * Die Herkunft (`referrer`) wird gekürzt, wenn sie eine eigene Seite ist: Der
 * Tracker meldet nach einem Seitenwechsel die vorige Adresse, mit allem, was
 * darin stand. Fremde Herkunft bleibt, wie der Browser sie nennt, außer sie
 * trägt eine Adresse dieser Seite in sich (Weiterleiter von Mail-Schutz und
 * Suchmaschinen); dann bleibt nur, woher der Besuch kam.
 *
 * Der Seitentitel bleibt unberührt. Auf der Suchseite steht darin der
 * Suchbegriff (app/[lang]/search/page.tsx).
 */

/** Unter diesem Namen steht der Filter auf `window`; `data-before-send` nennt ihn. */
export const UMAMI_BEFORE_SEND = 'synthszrUmamiBeforeSend'

const UTM_NAME = /^utm_[a-z0-9_]{1,40}$/

/** Notausgang für Adressen, die sich nicht lesen lassen. */
function cutAtQuery(raw: string): string {
  const end = raw.search(/[?#]/)
  return end === -1 ? raw : raw.slice(0, end)
}

/** Der Tracker schickt mal ganze Adressen, mal Pfade; die Form bleibt erhalten. */
const isPath = (raw: string) => raw.startsWith('/') && !raw.startsWith('//')

const withoutWww = (hostname: string) => hostname.replace(/^www\./, '')

/**
 * Adresse der gezählten Seite: Pfad plus `utm_*`, sonst nichts. Umami liest die
 * Kampagne aus genau diesen Parametern und nennt sie nur kleingeschrieben;
 * steht einer doppelt da, zählt wie bei Umami der erste.
 */
export function sanitizeTrackedUrl(raw: string, pageUrl: string): string {
  try {
    const url = new URL(raw, pageUrl)
    if (url.origin === 'null') return cutAtQuery(raw)

    const kept = new URLSearchParams()
    for (const [name, value] of url.searchParams) {
      const key = name.toLowerCase()
      if (UTM_NAME.test(key) && !kept.has(key)) kept.set(key, value)
    }
    const query = kept.toString()
    const path = url.pathname + (query ? `?${query}` : '')
    return isPath(raw) ? path : url.origin + path
  } catch {
    return cutAtQuery(raw)
  }
}

/**
 * Herkunft: eigene Seiten nur mit Pfad, fremde unverändert. Ein Weiterleiter
 * nennt die Zieladresse in seiner eigenen (`…/url?q=https://www.synthszr.com/…`),
 * samt Token; von ihm bleibt nur der Anfang bis zum Pfad.
 */
export function sanitizeReferrer(raw: string, pageUrl: string): string {
  if (!raw) return raw
  try {
    const page = new URL(pageUrl)
    const referrer = new URL(raw, page)
    const site = withoutWww(page.hostname)

    if (withoutWww(referrer.hostname) === site) {
      return isPath(raw) ? referrer.pathname : referrer.origin + referrer.pathname
    }
    const rest = (referrer.pathname + referrer.search + referrer.hash).toLowerCase()
    return rest.includes(site) ? `${referrer.protocol}//${referrer.host}/` : raw
  } catch {
    return cutAtQuery(raw)
  }
}

/**
 * Ein Datensatz des Trackers, gleich welcher Art (Seitenaufruf, Ereignis,
 * Fehler). `null` heißt: nicht senden. Das trifft nur, was sich nicht
 * einordnen lässt; ein Aufruf zu wenig wiegt leichter als ein Token zu viel.
 */
export function filterUmamiPayload<T>(payload: T, pageUrl: string): T | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  try {
    const next = { ...(payload as Record<string, unknown>) }
    for (const field of ['url', 'referrer'] as const) {
      const value = next[field]
      if (value === undefined || value === null) continue
      if (typeof value !== 'string') {
        delete next[field]
        continue
      }
      next[field] = field === 'url' ? sanitizeTrackedUrl(value, pageUrl) : sanitizeReferrer(value, pageUrl)
    }
    return next as T
  } catch {
    return null
  }
}

/**
 * Stellt den Filter auf `window`. Das muss geschehen, bevor der Tracker
 * geladen wird: Er sucht den Filter bei jedem Versand neu und schickt
 * ungefiltert, wenn er ihn nicht findet.
 */
export function installUmamiFilter(target: Window = window): void {
  const filter = (_type: string, payload: unknown) => filterUmamiPayload(payload, target.location.href)
  ;(target as unknown as Record<string, unknown>)[UMAMI_BEFORE_SEND] = filter
}
