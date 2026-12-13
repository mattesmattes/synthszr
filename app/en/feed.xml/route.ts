import { buildRssFeed } from '@/lib/rss/build-feed'

export const revalidate = 600

/** English RSS 2.0 feed of the latest 50 translated posts (en). */
export async function GET() {
  const xml = await buildRssFeed('en')
  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600',
    },
  })
}
