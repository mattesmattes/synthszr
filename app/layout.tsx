import type React from "react"
import type { Metadata } from "next"
import { IBM_Plex_Serif, Space_Mono } from "next/font/google"
import { Analytics } from "@/components/analytics"
import { ConsentBanner } from "@/components/consent-banner"
import { NewsletterPopup } from "@/components/newsletter-popup"
import { PageTracker } from "@/components/analytics/page-tracker"
import { SearchOverlay } from "@/components/search-overlay"
import { THEME_INIT_SCRIPT } from "@/lib/theme/script"
import { safeJsonLd } from "@/lib/seo/site"
import { PODCAST_APPLE, PODCAST_SPOTIFY } from "@/lib/podcast/platform-links"
import "./globals.css"

const ibmPlexSerif = IBM_Plex_Serif({
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  subsets: ["latin"],
  variable: "--font-serif",
})

const spaceMono = Space_Mono({
  weight: ["400", "700"],
  subsets: ["latin"],
  variable: "--font-mono",
})

export const metadata: Metadata = {
  metadataBase: new URL('https://www.synthszr.com'),
  title: "Synthszr — AI is about Synthesis not Efficiency.",
  description: "Exploring the intersection of business, design and technology in the age of AI",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    title: 'Synthszr — AI is about Synthesis not Efficiency.',
    description: 'Exploring the intersection of business, design and technology in the age of AI',
    url: 'https://www.synthszr.com',
    siteName: 'Synthszr',
    images: [
      {
        url: 'https://www.synthszr.com/og-image-v2.jpg',
        width: 1200,
        height: 630,
        alt: 'Synthszr — AI is about Synthesis not Efficiency.',
      },
    ],
    locale: 'de_DE',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Synthszr — AI is about Synthesis not Efficiency.',
    description: 'Exploring the intersection of business, design and technology in the age of AI',
    images: ['https://www.synthszr.com/og-image-v2.jpg'],
  },
  alternates: {
    types: {
      'application/rss+xml': [
        { url: '/feed.xml', title: 'Synthszr RSS (Deutsch)' },
        { url: '/en/feed.xml', title: 'Synthszr RSS (English)' },
      ],
    },
  },
}

// Site-weite Organization-Entity — Grundlage für Publisher-Verknüpfung in
// Article-/Breadcrumb-Schemas (Posts) und Brand-Erkennung.
//
// description/contactPoint/address ergänzt (is-agentic-Scan 2026-09-16,
// "Organization schema completeness"). Adresse und E-Mail sind dieselben
// bereits öffentlichen Angaben wie im Impressum (OH-SO Digital GmbH, Betreiber
// von Synthszr) — keine neue Offenlegung, nur strukturiert für Agenten lesbar.
const orgLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': 'https://www.synthszr.com/#organization',
  name: 'Synthszr',
  legalName: 'OH-SO Digital GmbH',
  description: 'Daily AI-news synthesis across business, design, UX, and tech — plus Synthszr Charts (daily AI product momentum) and Synthszr Stocks / Premarket ratings.',
  url: 'https://www.synthszr.com',
  logo: {
    '@type': 'ImageObject',
    url: 'https://www.synthszr.com/apple-touch-icon.png',
    width: 180,
    height: 180,
  },
  sameAs: [
    'https://www.linkedin.com/in/mattes/',
    PODCAST_APPLE.url,
    PODCAST_SPOTIFY.url,
  ],
  contactPoint: {
    '@type': 'ContactPoint',
    email: 'hi@oh-so.com',
    contactType: 'customer support',
  },
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'Harkortstraße 95',
    postalCode: '22765',
    addressLocality: 'Hamburg',
    addressCountry: 'DE',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="de">
      <head>
        {/* Korrigiert html lang pro Locale, ohne das Root-Layout dynamisch zu
            machen (headers() würde ISR/Edge-Caching deaktivieren). Läuft vor
            First Paint; Googlebot rendert JS und sieht den korrekten Wert. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){var l=location.pathname.split('/')[1];if(/^(de|en|fr|es|it|pt|nl|pl|cs|nds)$/.test(l))document.documentElement.lang=l})()",
          }}
        />
        <link rel="preconnect" href="https://zadrjbyszvsusukajsbp.supabase.co" />
        <link rel="dns-prefetch" href="https://zadrjbyszvsusukajsbp.supabase.co" />
        {/* Cover images live on Vercel Blob — preconnect saves the
            DNS + TLS handshake (~200–500 ms) before the LCP fetch. */}
        <link rel="preconnect" href="https://lbrzdn804nhy3kox.public.blob.vercel-storage.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://lbrzdn804nhy3kox.public.blob.vercel-storage.com" />
        <link rel="alternate" type="application/rss+xml" title="Synthszr RSS" href="https://www.synthszr.com/feed.xml" />
        {/* Theme VOR dem Rendern setzen — sonst blitzt bei jedem Seitenaufruf
            kurz die helle Fassung auf. Muss blockierend im <head> stehen: ein
            useEffect oder ein deferred Script kommen zu spaet. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className={`${ibmPlexSerif.variable} ${spaceMono.variable} min-h-screen font-serif antialiased`}>
        {children}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(orgLd) }}
        />
        <SearchOverlay />
        <PageTracker />
        <Analytics />
        <ConsentBanner />
        <NewsletterPopup />
      </body>
    </html>
  )
}
