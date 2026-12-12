import { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  const allow = ['/', '/api/agents/', '/api/mcp', '/api/glossary/', '/api/rankings/products']
  const disallow = ['/admin/', '/api/', '/login', '/docs/']

  return {
    rules: [
      {
        userAgent: '*',
        allow,
        // Kein /_next/-Disallow: Googlebot braucht CSS/JS zum Rendern und
        // /_next/image für Google Images. Kein /newsletter/-Disallow: die
        // Seiten tragen noindex (Layout-Metadata) — das Signal wirkt nur,
        // wenn Google die Seite crawlen darf. /docs/ bleibt gesperrt.
        disallow,
      },
      { userAgent: 'OAI-SearchBot', allow, disallow },
      { userAgent: 'GPTBot', allow, disallow },
      { userAgent: 'PerplexityBot', allow, disallow },
      { userAgent: 'Claude-SearchBot', allow, disallow },
      { userAgent: 'ClaudeBot', allow, disallow },
      { userAgent: 'Applebot-Extended', allow, disallow },
      { userAgent: 'Google-Extended', allow, disallow },
    ],
    sitemap: 'https://www.synthszr.com/sitemap.xml',
  }
}
