import { buildContentSecurityPolicy } from './lib/security/csp.mjs'

const rawUmamiHost = (process.env.UMAMI_HOST || 'https://cloud.umami.is').trim().replace(/\/+$/, '')
const umamiHost = /^https:\/\//.test(rawUmamiHost) ? rawUmamiHost : 'https://cloud.umami.is'

/** @type {import('next').NextConfig} */
const nextConfig = {
  // X-Powered-By: Next.js nicht verraten (Info-Disclosure)
  poweredByHeader: false,
  experimental: {
    agentUpgrade: 'security',
  },
  serverExternalPackages: ['@huggingface/transformers', 'onnxruntime-node'],
  // onnxruntime_binding.node dynamically links libonnxruntime.so.1 via $ORIGIN,
  // which @vercel/nft does not trace from JS require() calls. Explicitly include
  // the Linux shared libs for podcast routes while excluding unused platforms
  // and the 22 MB duplicate libonnxruntime.so.1.<minor>.<patch> copy.
  outputFileTracingIncludes: process.platform === 'linux' && (process.arch === 'x64' || process.arch === 'arm64') ? {
    '/api/podcast/**': [
      `./node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v3/linux/${process.arch}/libonnxruntime.so.1`,
      `./node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v3/linux/${process.arch}/libonnxruntime_providers_shared.so`,
      `./node_modules/onnxruntime-node/bin/napi-v3/linux/${process.arch}/libonnxruntime.so.1`,
      `./node_modules/onnxruntime-node/bin/napi-v3/linux/${process.arch}/libonnxruntime_providers_shared.so`,
    ],
  } : {},
  outputFileTracingExcludes: process.platform === 'linux' && (process.arch === 'x64' || process.arch === 'arm64') ? {
    '/api/podcast/**': [
      '**/onnxruntime-node/bin/napi-v3/darwin/**',
      '**/onnxruntime-node/bin/napi-v3/win32/**',
      `**/onnxruntime-node/bin/napi-v3/linux/${process.arch === 'x64' ? 'arm64' : 'x64'}/**`,
      `**/onnxruntime-node/bin/napi-v3/linux/${process.arch}/libonnxruntime.so.1.*`,
    ],
  } : {},
  transpilePackages: ['@chenglou/pretext'],
  images: {
    // Next Image Optimization aktiv (AVIF/WebP on-the-fly statt 1408px-PNG).
    // Einzige Remote-Quelle für Cover/Thumbnails ist Vercel Blob
    // (post_images.image_url — per DB-Check der einzige Host). Der
    // Google-Favicon-Service läuft über rohe <img>-Tags, nicht next/image.
    formats: ['image/avif', 'image/webp'],
    qualities: [80],
    remotePatterns: [
      { protocol: 'https', hostname: 'lbrzdn804nhy3kox.public.blob.vercel-storage.com' },
    ],
  },

  // 301 redirects for deleted posts
  async redirects() {
    return [
      {
        source: '/de/posts/ai-powerhouses-at-a-dead-end-and-the-new-world-disorder',
        destination: '/de/archive',
        permanent: true,
      },
      {
        source: '/de/posts/anthropic-openai-apple-a-matter-of-compromise',
        destination: '/de/archive',
        permanent: true,
      },
    ]
  },

  // Agent-Card unter beiden A2A-Konventionen (v0.2 agent.json + v0.3 agent-card.json)
  async rewrites() {
    return [
      { source: '/.well-known/agent-card.json', destination: '/api/agents/card' },
      { source: '/.well-known/agent.json', destination: '/api/agents/card' },
      // Jahresrückblick: eigenständige statische Seite aus public/wrapped
      { source: '/wrapped', destination: '/wrapped/index.html' },
      // First-party proxy for Umami Analytics (keeps CSP on 'self' & reduces adblocker false positives)
      { source: '/u/script.js', destination: `${umamiHost}/script.js` },
      { source: '/u/api/send', destination: `${umamiHost}/api/send` },
    ]
  },

  // Security headers
  async headers() {
    return [
      {
        // Nicht-Produktions-Hosts (*.vercel.app: Produktions-Alias UND alle
        // Preview-Deployments) auf noindex — verhindert Duplicate-Content-
        // Indexierung neben www.synthszr.com. Previews bleiben voll nutzbar.
        source: '/:path*',
        has: [{ type: 'host', value: '.*\\.vercel\\.app' }],
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow',
          },
        ],
      },
      {
        source: '/:path*',
        headers: [
          {
            // HSTS: erzwingt HTTPS für 2 Jahre inkl. Subdomains (Preload-fähig).
            // Schützt vor Protocol-Downgrade / SSL-Stripping.
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            // Content-Security-Policy — zentral in lib/security/csp.mjs
            // (SEC-009). Produktiv ohne 'unsafe-eval'; die verbleibende
            // 'unsafe-inline'-Ausnahme für script-src ist dort begründet.
            key: 'Content-Security-Policy',
            value: buildContentSecurityPolicy({
              development: process.env.NODE_ENV !== 'production',
            }),
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
      {
        // RFC 8288 Link-Header für maschinelle Agent-Discovery auf Start- & Artikelseiten
        source: '/:locale(de|en|fr|cs|nds)/:path*',
        headers: [
          {
            key: 'Link',
            value: '<https://www.synthszr.com/agents/skill.md?src=head>; rel="agent-skill"; type="text/markdown", <https://www.synthszr.com/.well-known/agent-card.json>; rel="describedby"; type="application/json", <https://www.synthszr.com/api/mcp>; rel="service"; type="application/json"',
          },
        ],
      },
    ]
  },
}

export default nextConfig
