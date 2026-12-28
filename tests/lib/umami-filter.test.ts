import { describe, expect, it } from 'vitest'
import {
  UMAMI_BEFORE_SEND,
  filterUmamiPayload,
  installUmamiFilter,
  sanitizeReferrer,
  sanitizeTrackedUrl,
} from '@/lib/analytics/umami-filter'

const SITE = 'https://www.synthszr.com'
const PAGE = `${SITE}/de/posts/beispiel?ct=AUSWEIS`

describe('sanitizeTrackedUrl', () => {
  it('lässt von der Adresse nur Pfad und utm_* übrig', () => {
    const landing =
      `${SITE}/de?utm_source=google&utm_medium=cpc&utm_campaign=brand_de&utm_term=ki+news&utm_content=anzeige-a` +
      '&gclid=KLICK&fbclid=FB&msclkid=MS&ttclid=TT&li_fat_id=LI&twclid=TW&token=TOKEN&ct=AUSWEIS&ref=CODE&q=suche#abschnitt'

    expect(sanitizeTrackedUrl(landing, landing)).toBe(
      `${SITE}/de?utm_source=google&utm_medium=cpc&utm_campaign=brand_de&utm_term=ki+news&utm_content=anzeige-a`,
    )
  })

  it.each([
    ['Einstellungen im Newsletter', '/de/newsletter/preferences?token=TOKEN', '/de/newsletter/preferences'],
    ['Abmelden', '/newsletter/unsubscribe?token=TOKEN', '/newsletter/unsubscribe'],
    ['Kommentar-Ausweis', '/de/posts/beispiel?ct=AUSWEIS', '/de/posts/beispiel'],
    ['Rückkehr aus dem Newsletter', '/de/posts/beispiel?ct=AUSWEIS&take=idx:3#take', '/de/posts/beispiel'],
    ['Empfehlungscode', '/?ref=CODE', '/'],
    ['Suche', '/de/search?q=wer+ist+max+mustermann', '/de/search'],
    ['Sprungmarke', '/de/posts/beispiel#access_token=JWT', '/de/posts/beispiel'],
    ['ohne Parameter', '/de/rankings', '/de/rankings'],
  ])('%s: %s', (_fall, adresse, erwartet) => {
    expect(sanitizeTrackedUrl(`${SITE}${adresse}`, PAGE)).toBe(`${SITE}${erwartet}`)
    expect(sanitizeTrackedUrl(adresse, PAGE)).toBe(erwartet)
  })

  it('lässt nichts durch, was nur ähnlich heißt', () => {
    const adresse = '/de?utm=a&utm_=b&xutm_source=c&utm-source=d&utm_source[]=e&utm_source.x=f&utm_medium=cpc'
    expect(sanitizeTrackedUrl(adresse, PAGE)).toBe('/de?utm_medium=cpc')
  })

  it('schreibt utm-Namen klein und nimmt bei doppelten den ersten', () => {
    expect(sanitizeTrackedUrl('/de?UTM_Source=newsletter&utm_source=zweiter', PAGE)).toBe('/de?utm_source=newsletter')
  })

  it('gibt Zugangsdaten vor dem Hostnamen nicht weiter', () => {
    expect(sanitizeTrackedUrl('https://nutzer:passwort@www.synthszr.com/de?token=TOKEN', PAGE)).toBe(`${SITE}/de`)
  })

  it('kürzt am ersten ? oder #, was sich nicht lesen lässt', () => {
    expect(sanitizeTrackedUrl('https://[kaputt/de?token=TOKEN#x', PAGE)).toBe('https://[kaputt/de')
    expect(sanitizeTrackedUrl('/de?token=TOKEN', 'keine adresse')).toBe('/de')
    expect(sanitizeTrackedUrl('about:blank?token=TOKEN', PAGE)).toBe('about:blank')
  })
})

describe('sanitizeReferrer', () => {
  it('lässt leere Herkunft leer', () => {
    expect(sanitizeReferrer('', PAGE)).toBe('')
  })

  it('kürzt die vorige eigene Seite auf den Pfad', () => {
    // So meldet der Tracker die Herkunft nach einem Seitenwechsel: als Pfad.
    expect(sanitizeReferrer('/de/newsletter/preferences?token=TOKEN#x', PAGE)).toBe('/de/newsletter/preferences')
    expect(sanitizeReferrer(`${SITE}/de?utm_source=google&gclid=KLICK`, PAGE)).toBe(`${SITE}/de`)
  })

  it('zählt die Domain mit und ohne www als eigene Seite', () => {
    expect(sanitizeReferrer('https://synthszr.com/de/posts/beispiel?ct=AUSWEIS', PAGE)).toBe(
      'https://synthszr.com/de/posts/beispiel',
    )
  })

  it('lässt fremde Herkunft, wie der Browser sie nennt', () => {
    for (const fremd of [
      'https://www.google.com/',
      'https://news.ycombinator.com/item?id=123',
      'https://www.synthszr.com.example.org/de?x=1',
      'android-app://com.google.android.gm/',
    ]) {
      expect(sanitizeReferrer(fremd, PAGE)).toBe(fremd)
    }
  })

  it('kürzt Weiterleiter, die eine Adresse dieser Seite in sich tragen', () => {
    const ziel = encodeURIComponent(`${SITE}/de/newsletter/preferences?token=TOKEN`)
    expect(sanitizeReferrer(`https://www.google.com/url?q=${ziel}&sa=D`, PAGE)).toBe('https://www.google.com/')
    expect(
      sanitizeReferrer(`https://urldefense.com/v3/__${SITE}/de/posts/beispiel?ct=AUSWEIS__;!!abc`, PAGE),
    ).toBe('https://urldefense.com/')
  })

  it('kürzt am ersten ? oder #, was sich nicht lesen lässt', () => {
    expect(sanitizeReferrer('https://[kaputt/?token=TOKEN', PAGE)).toBe('https://[kaputt/')
  })
})

describe('filterUmamiPayload', () => {
  const seitenaufruf = {
    website: '00000000-0000-4000-8000-000000000000',
    hostname: 'www.synthszr.com',
    title: 'Beispiel | Synthszr',
    url: `${SITE}/de/posts/beispiel?ct=AUSWEIS&utm_source=newsletter#take`,
    referrer: '/de/newsletter/preferences?token=TOKEN',
  }

  it('säubert Adresse und Herkunft und lässt den Rest, wie er ist', () => {
    const eingang = { ...seitenaufruf }
    expect(filterUmamiPayload(eingang, PAGE)).toEqual({
      ...seitenaufruf,
      url: `${SITE}/de/posts/beispiel?utm_source=newsletter`,
      referrer: '/de/newsletter/preferences',
    })
    expect(eingang).toEqual(seitenaufruf)
  })

  it('behandelt eigene Ereignisse wie Seitenaufrufe', () => {
    const ereignis = { ...seitenaufruf, name: 'podcast_play', data: { locale: 'de' } }
    expect(filterUmamiPayload(ereignis, PAGE)).toMatchObject({
      name: 'podcast_play',
      data: { locale: 'de' },
      url: `${SITE}/de/posts/beispiel?utm_source=newsletter`,
      referrer: '/de/newsletter/preferences',
    })
  })

  it('nimmt Adresse und Herkunft heraus, wenn sie kein Text sind', () => {
    const seltsam = { website: 'x', url: { href: `${SITE}/de?token=TOKEN` }, referrer: 42 }
    expect(filterUmamiPayload(seltsam, PAGE)).toEqual({ website: 'x' })
  })

  it('sendet nicht, was kein Datensatz ist', () => {
    for (const eingang of [null, undefined, '', `${SITE}/de?token=TOKEN`, 7, ['a']]) {
      expect(filterUmamiPayload(eingang, PAGE)).toBeNull()
    }
  })
})

describe('installUmamiFilter', () => {
  it('stellt den Filter unter dem Namen auf window, den data-before-send nennt', () => {
    const fenster = { location: { href: PAGE } } as unknown as Window
    installUmamiFilter(fenster)

    const filter = (fenster as unknown as Record<string, unknown>)[UMAMI_BEFORE_SEND] as (
      type: string,
      payload: unknown,
    ) => unknown
    expect(typeof filter).toBe('function')
    expect(filter('event', { url: PAGE, referrer: '' })).toEqual({ url: `${SITE}/de/posts/beispiel`, referrer: '' })
  })

  it('liest die Adresse der Seite bei jedem Versand neu', () => {
    const ort = { href: `${SITE}/de` }
    const fenster = { location: ort } as unknown as Window
    installUmamiFilter(fenster)
    const filter = (fenster as unknown as Record<string, (type: string, payload: unknown) => unknown>)[UMAMI_BEFORE_SEND]

    // Fremd, solange die Seite woanders liegt; eigen, sobald sie dort liegt.
    const herkunft = 'https://staging.example.org/de?token=TOKEN'
    expect(filter('event', { referrer: herkunft })).toEqual({ referrer: herkunft })
    ort.href = 'https://staging.example.org/de/posts/beispiel'
    expect(filter('event', { referrer: herkunft })).toEqual({ referrer: 'https://staging.example.org/de' })
  })
})
