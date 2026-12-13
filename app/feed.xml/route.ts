import { buildRssFeed } from '@/lib/rss/build-feed'

export const revalidate = 600

/** RSS 2.0 der letzten 50 veröffentlichten Posts (de) — Crawl-Frische-Signal
 *  für Google und Kanal für Feedreader/Aggregatoren. */
export async function GET() {
  const xml = await buildRssFeed('de')
  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600',
    },
  })
}
