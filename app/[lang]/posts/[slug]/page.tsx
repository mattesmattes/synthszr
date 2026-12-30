import { Suspense } from "react"
import ReactDOM from "react-dom"
import { notFound, permanentRedirect } from "next/navigation"
import Link from "next/link"
import { getImageProps } from "next/image"
import { createAnonClient, createAdminClient } from "@/lib/supabase/admin"
import { PostContentView } from "@/components/post-content-view"
import { PostProductLinks } from "@/components/post-product-links"
import { SiteFooter } from "@/components/site-footer"
import { AdPromo } from "@/components/ad-promo"
import { PostCompanies } from "@/components/companies/post-companies"
import { getCompanyMentionsForPost } from "@/lib/companies/recent-posts"
import { SwipeNavigation } from "@/components/swipe-navigation"
import { BloomLanguageSwitcher } from "@/components/bloom-language-switcher"
import { PostSearchHighlight } from "@/components/post-search-highlight"
import { AudioPlayer } from "@/components/audio-player"
import { PodcastBadges } from "@/components/podcast-badges"
import { ArrowLeft, ArrowRight } from "lucide-react"
import { getTranslations } from "@/lib/i18n/get-translations"
import { generateLocalizedMetadata, cleanMetaDescription } from "@/lib/i18n/metadata"
import { formatUpdateDate, LOCALE_STRINGS } from "@/lib/i18n/config"
import { SITE_URL, safeJsonLd } from "@/lib/seo/site"
import { listPublishedComments, readerCommentsOnly, type PostSource } from "@/lib/comments/service"
import { skillUrl } from "@/lib/agents/discovery"
import { AgentReplyButton } from "@/components/comments/agent-reply-button"
import { AUTHOR, EDITED_BY_LABEL } from "@/lib/data/author"
import { getCompanyHref } from "@/lib/stock-synthszr/slug"
import { PODCAST_APPLE, PODCAST_SPOTIFY } from "@/lib/podcast/platform-links"
import type { LanguageCode } from "@/lib/types"
import type { Metadata } from "next"

// ISR: revalidate every 10 min. Post + translation reads use the anon client,
// so Next.js prerenders and the Vercel edge caches. Invalidate via
// revalidatePostPaths() when a post is edited (admin generated-posts PATCH/PUT)
// or a comment changes. War 60 s — unter Crawler-Dauerlast rendert eine
// Seite so oft neu, wie revalidate erlaubt (Egress-Befund 2026-09-19).
export const revalidate = 600

// Leeres generateStaticParams aktiviert on-demand ISR: ohne diese Funktion
// behandelt Vercel Dynamic-Segment-Routen als voll-dynamisch und ignoriert
// revalidate (gleicher Fix wie rankings/[slug], dort prod-verifiziert).
export async function generateStaticParams() {
  return []
}

interface PostData {
  id: string
  title: string
  slug: string
  excerpt: string | null
  content: Record<string, unknown>
  originalContent?: Record<string, unknown> // Original German content for company detection
  category: string
  created_at: string
  cover_image_url?: string | null
  desktop_cover_url?: string | null
  pending_queue_item_ids?: string[] | null
}

interface AdjacentPost {
  slug: string
  title: string
  created_at: string
}

interface PageProps {
  params: Promise<{ lang: string; slug: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, slug } = await params
  const locale = lang as LanguageCode
  const supabase = createAnonClient()

  // Try to find post
  let post: { title: string; excerpt: string | null; cover_image_url?: string | null; created_at?: string } | null = null
  let postId: string | null = null

  const { data: manualPost } = await supabase
    .from("posts")
    .select("title, excerpt, cover_image_url, created_at")
    .eq("slug", slug)
    .eq("published", true)
    .single()

  if (manualPost) {
    post = manualPost
  } else {
    // Try by original slug
    const { data: aiPost } = await supabase
      .from("generated_posts")
      .select("id, title, excerpt, cover_image_id, created_at")
      .eq("slug", slug)
      .eq("status", "published")
      .single()

    if (aiPost) {
      // Fetch cover image URL for OG tags
      let coverImageUrl: string | null = null
      if (aiPost.cover_image_id) {
        const { data: coverImage } = await supabase
          .from("post_images")
          .select("image_url")
          .eq("id", aiPost.cover_image_id)
          .single()
        coverImageUrl = coverImage?.image_url || null
      }
      post = { ...aiPost, cover_image_url: coverImageUrl }
      postId = aiPost.id
    } else if (locale !== 'de') {
      // Try by translated slug
      const { data: translationBySlug } = await supabase
        .from('content_translations')
        .select('generated_post_id, title, excerpt')
        .eq('slug', slug)
        .eq('language_code', locale)
        .eq('translation_status', 'completed')
        .single()

      if (translationBySlug?.generated_post_id) {
        const { data: parentPost } = await supabase
          .from('generated_posts')
          .select('id, cover_image_id, created_at')
          .eq('id', translationBySlug.generated_post_id)
          .eq('status', 'published')
          .maybeSingle()

        if (parentPost) {
          let coverImageUrl: string | null = null
          if (parentPost.cover_image_id) {
            const { data: coverImage } = await supabase
              .from('post_images')
              .select('image_url')
              .eq('id', parentPost.cover_image_id)
              .single()
            coverImageUrl = coverImage?.image_url || null
          }
          post = {
            title: translationBySlug.title || '',
            excerpt: translationBySlug.excerpt,
            cover_image_url: coverImageUrl,
            created_at: parentPost.created_at,
          }
          postId = translationBySlug.generated_post_id
        }
      }
    }
  }

  // If we found a post by original slug and locale is not German, get translated metadata
  // while preserving cover_image_url and created_at!
  if (post && postId && locale !== 'de') {
    const { data: translation } = await supabase
      .from('content_translations')
      .select('title, excerpt')
      .eq('generated_post_id', postId)
      .eq('language_code', locale)
      .eq('translation_status', 'completed')
      .single()

    if (translation) {
      post = {
        ...post,
        title: translation.title || post.title,
        excerpt: translation.excerpt ?? post.excerpt,
      }
    }
  }

  if (!post) {
    return { title: 'Not Found' }
  }

  // Per-locale paths: every locale has its own (translated) slug.
  let pathByLocale: Partial<Record<LanguageCode, string>> | undefined
  let availableLocales: LanguageCode[] = ['de']
  if (postId) {
    const [{ data: origPost }, { data: slugRows }] = await Promise.all([
      supabase
        .from('generated_posts')
        .select('slug')
        .eq('id', postId)
        .single(),
      supabase
        .from('content_translations')
        .select('language_code, slug')
        .eq('generated_post_id', postId)
        .eq('translation_status', 'completed'),
    ])
    pathByLocale = { de: `/posts/${origPost?.slug || slug}` }
    const locSet = new Set<LanguageCode>(['de'])
    for (const row of slugRows || []) {
      if (row.slug) {
        const loc = row.language_code as LanguageCode
        pathByLocale[loc] = `/posts/${row.slug}`
        locSet.add(loc)
      }
    }
    availableLocales = Array.from(locSet)
  }

  const metadata = generateLocalizedMetadata({
    title: `${post.title} — Synthszr`,
    description: post.excerpt ? cleanMetaDescription(post.excerpt) : undefined,
    path: `/posts/${slug}`,
    availableLocales,
    pathByLocale,
    locale: locale,
    ogImage: post.cover_image_url || undefined,
    ogType: 'article',
  })
  // Für Agenten, die den Artikel lesen: wo sie antworten dürfen (Konzept 2026-10-29).
  return { ...metadata, other: { ...(metadata.other ?? {}), 'ai-agents': skillUrl('head') } }
}

export default async function PostPage({ params }: PageProps) {
  const { lang, slug } = await params
  const locale = lang as LanguageCode
  const t = await getTranslations(locale)
  const supabase = createAnonClient()

  // Try to find in manual posts first
  let { data: post } = await supabase
    .from("posts")
    .select("*")
    .eq("slug", slug)
    .eq("published", true)
    .single()

  // Quelltabelle für Kommentare und Take-Barometer: beide binden an
  // (post_source, post_id), weil Slugs pro Sprache verschieden sind und es
  // zwei Post-Tabellen gibt.
  const postSource: PostSource = post ? 'posts' : 'generated_posts'

  // If not found, try AI-generated posts
  if (!post) {
    // First try by original slug
    let { data: aiPost } = await supabase
      .from("generated_posts")
      .select("id, title, slug, excerpt, content, category, created_at, updated_at, cover_image_id, pending_queue_item_ids")
      .eq("slug", slug)
      .eq("status", "published")
      .single()

    // If not found and locale is not German, try finding by translated slug
    if (!aiPost && locale !== 'de') {
      const { data: translationBySlug } = await supabase
        .from('content_translations')
        .select('generated_post_id')
        .eq('slug', slug)
        .eq('language_code', locale)
        .eq('translation_status', 'completed')
        .single()

      if (translationBySlug?.generated_post_id) {
        const { data: postByTranslatedSlug } = await supabase
          .from("generated_posts")
          .select("id, title, slug, excerpt, content, category, created_at, updated_at, cover_image_id, pending_queue_item_ids")
          .eq("id", translationBySlug.generated_post_id)
          .eq("status", "published")
          .single()
        aiPost = postByTranslatedSlug
      }
    }

    if (aiPost) {
      // Fetch cover image if exists
      let coverImageUrl: string | null = null
      if (aiPost.cover_image_id) {
        const { data: coverImage } = await supabase
          .from("post_images")
          .select("image_url")
          .eq("id", aiPost.cover_image_id)
          .single()
        coverImageUrl = coverImage?.image_url || null
      }

      // Fetch desktop cover if exists
      let desktopCoverUrl: string | null = null
      if (aiPost.id) {
        const { data: desktopCover } = await supabase
          .from('post_images')
          .select('image_url')
          .eq('post_id', aiPost.id)
          .eq('image_type', 'cover_desktop')
          .eq('generation_status', 'completed')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        desktopCoverUrl = desktopCover?.image_url || null
      }

      // Parse original content
      const originalContent = typeof aiPost.content === 'string' ? JSON.parse(aiPost.content) : aiPost.content

      // Fetch translation if not default locale
      let translatedTitle = aiPost.title
      let translatedExcerpt = aiPost.excerpt
      let translatedContent = originalContent
      let translatedSlug: string | null = null
      let hasTranslation = false

      if (locale !== 'de') {
        const { data: translation } = await supabase
          .from('content_translations')
          .select('title, excerpt, content, slug')
          .eq('generated_post_id', aiPost.id)
          .eq('language_code', locale)
          .eq('translation_status', 'completed')
          .single()

        if (translation) {
          // Canonicalize German slug on non-DE locale via 301 to the translated slug
          if (translation.slug && translation.slug !== slug) {
            permanentRedirect(`/${locale}/posts/${translation.slug}`)
          }
          translatedTitle = translation.title || aiPost.title
          translatedExcerpt = translation.excerpt ?? aiPost.excerpt
          translatedContent = translation.content as Record<string, unknown> || originalContent
          translatedSlug = translation.slug || null
          hasTranslation = true
        }
      }

      post = {
        ...aiPost,
        slug: translatedSlug || aiPost.slug || aiPost.id,
        title: translatedTitle,
        excerpt: translatedExcerpt,
        category: aiPost.category || 'AI & Tech',
        content: translatedContent,
        // Pass original German content for company detection when using translation
        originalContent: hasTranslation ? originalContent : undefined,
        cover_image_url: coverImageUrl,
        desktop_cover_url: desktopCoverUrl,
        pending_queue_item_ids: aiPost.pending_queue_item_ids
      } as PostData
    }
  }

  if (!post) {
    notFound()
  }

  // Load the post's podcast episode metadata (MP3, duration, Apple URL) for badges + schema
  const adminDb = createAdminClient()
  const { data: pp } = await adminDb
    .from('post_podcasts')
    .select('apple_episode_url, audio_url, duration_seconds')
    .eq('post_id', post.id)
    .eq('status', 'completed')
    .order('locale', { ascending: locale === 'de' })
    .limit(1)
    .maybeSingle()
  const appleEpisodeUrl = pp?.apple_episode_url ?? null
  const audioUrl = pp?.audio_url ?? null
  const durationSeconds = typeof pp?.duration_seconds === 'number' && pp.duration_seconds > 0
    ? pp.duration_seconds
    : null

  // Erwähnte Unternehmen für den Block über der Newsletter-Box. Nutzt den schon
  // vorhandenen adminDb: post_company_mentions ist RLS-gesperrt, und ein zweiter
  // Client für dieselbe Anfrage wäre nur Overhead.
  const mentionedCompanies = await getCompanyMentionsForPost(adminDb, post.id)

  // „Eure Takes": SSR-Liste für Crawler (im HTML!) und als Startzustand des
  // Client-Widgets, plus exakter Zähler fürs JSON-LD. Beide Abfragen parallel —
  // sie hängen nicht voneinander ab und laufen bei jedem ISR-Rebuild.
  // KEIN take_feedback-Zähler mehr: die anonymen Barometer-Votes gehören nicht
  // ins Markup (Review-Befund 3/9), also braucht die Seite sie hier nicht.
  // Je Sprachfassung: Agenten-Takes tragen lang, Bestand (null) zählt überall.
  const [publishedComments, commentCountResult] = await Promise.all([
    listPublishedComments(adminDb, postSource, post.id, 50, undefined, locale),
    adminDb
      .from('post_comments')
      .select('id', { count: 'exact', head: true })
      .eq('post_source', postSource)
      .eq('post_id', post.id)
      .eq('status', 'published')
      .eq('author_kind', 'reader')
      .or(`lang.eq.${locale},lang.is.null`),
  ])
  // Schema-Markup nur aus Leser-Takes (Agenten-Takes sind unmoderiert).
  const schemaComments = readerCommentsOnly(publishedComments)
  const commentCount = commentCountResult.count

  // Fetch adjacent posts for navigation
  const currentDate = post.created_at

  // Get newer post (next)
  const { data: newerPosts } = await supabase
    .from("generated_posts")
    .select("id, slug, title, created_at")
    .eq("status", "published")
    .gt("created_at", currentDate)
    .order("created_at", { ascending: true })
    .limit(1)

  // Get older post (previous)
  const { data: olderPosts } = await supabase
    .from("generated_posts")
    .select("id, slug, title, created_at")
    .eq("status", "published")
    .lt("created_at", currentDate)
    .order("created_at", { ascending: false })
    .limit(1)

  let newerPost: AdjacentPost | null = newerPosts?.[0] || null
  let olderPost: AdjacentPost | null = olderPosts?.[0] || null

  if (locale !== 'de') {
    const adjIds = [newerPosts?.[0]?.id, olderPosts?.[0]?.id].filter((id): id is string => Boolean(id))
    if (adjIds.length > 0) {
      const { data: adjTrs } = await supabase
        .from('content_translations')
        .select('generated_post_id, slug, title')
        .eq('language_code', locale)
        .eq('translation_status', 'completed')
        .in('generated_post_id', adjIds)
      const adjMap = new Map((adjTrs || []).map((r) => [r.generated_post_id, r]))
      if (newerPosts?.[0]) {
        const tr = adjMap.get(newerPosts[0].id)
        if (tr?.slug) newerPost = { slug: tr.slug, title: tr.title || newerPosts[0].title, created_at: newerPosts[0].created_at }
      }
      if (olderPosts?.[0]) {
        const tr = adjMap.get(olderPosts[0].id)
        if (tr?.slug) olderPost = { slug: tr.slug, title: tr.title || olderPosts[0].title, created_at: olderPosts[0].created_at }
      }
    }
  }

  const formatDateWithWeekday = (date: string) => {
    return formatUpdateDate(date, locale)
  }

  const formatNavDate = (date: string) => {
    return new Date(date).toLocaleDateString(LOCALE_STRINGS[locale] ?? 'en-US', {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    })
  }

  // Frische-Signal (Design 2026-08-09): neue Kommentare ändern die Seite real —
  // dateModified spiegelt das. Der jüngere von Artikel-Update und neuestem
  // freigegebenen Kommentar gewinnt.
  const newestCommentAt = schemaComments[0]?.publishedAt
  const dateModified = [post.updated_at, newestCommentAt]
    .filter((d): d is string => !!d)
    .sort()
    .pop()

  const canonicalPostUrl = `${SITE_URL}/${locale}/posts/${post.slug}`

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.title,
    mainEntityOfPage: canonicalPostUrl,
    inLanguage: locale,
    isAccessibleForFree: true,
    ...(post.category && { articleSection: post.category }),
    datePublished: post.created_at,
    ...(dateModified && { dateModified }),
    ...((commentCount ?? 0) > 0 && {
      commentCount: commentCount,
      comment: schemaComments.slice(0, 20).map((c) => ({
        '@type': 'Comment',
        text: c.body.length > 500 ? `${c.body.slice(0, 500)}…` : c.body,
        dateCreated: c.publishedAt,
        author: { '@type': 'Person', name: c.displayName },
      })),
      interactionStatistic: {
        '@type': 'InteractionCounter',
        interactionType: 'https://schema.org/CommentAction',
        userInteractionCount: commentCount,
      },
    }),
    author: {
      '@type': 'Person',
      name: AUTHOR.name,
      url: `${SITE_URL}/${locale}/author/${AUTHOR.slug}`,
      sameAs: [AUTHOR.linkedin],
    },
    publisher: {
      '@id': `${SITE_URL}/#organization`,
      '@type': 'Organization',
      name: 'Synthszr',
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/apple-touch-icon.png` },
    },
    ...(mentionedCompanies.length > 0 && {
      mentions: mentionedCompanies.map((c) => ({
        '@type': 'Organization',
        name: c.name,
        url: `${SITE_URL}${getCompanyHref(c.slug, locale)}`,
      })),
    }),
    ...(post.excerpt && { description: post.excerpt }),
    ...(post.cover_image_url && { image: post.cover_image_url }),
  }

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: t['nav.home'] ?? 'Home', item: `${SITE_URL}/${locale}` },
      { '@type': 'ListItem', position: 2, name: t['nav.archive'] ?? 'Archiv', item: `${SITE_URL}/${locale}/archive` },
      { '@type': 'ListItem', position: 3, name: post.title },
    ],
  }

  // Podcast-Folge als strukturierte Daten — sobald Audio-MP3 oder Apple-Episode existiert.
  const podcastLd = (audioUrl || appleEpisodeUrl)
    ? {
        '@context': 'https://schema.org',
        '@type': 'PodcastEpisode',
        name: post.title,
        ...(post.excerpt && { description: post.excerpt }),
        url: appleEpisodeUrl || canonicalPostUrl,
        datePublished: post.created_at,
        inLanguage: locale,
        ...(durationSeconds && { duration: `PT${durationSeconds}S` }),
        partOfSeries: {
          '@type': 'PodcastSeries',
          name: 'Synthszr',
          url: SITE_URL,
          sameAs: [PODCAST_APPLE.url, PODCAST_SPOTIFY.url],
        },
        associatedMedia: audioUrl
          ? { '@type': 'AudioObject', contentUrl: audioUrl, encodingFormat: 'audio/mpeg' }
          : { '@type': 'AudioObject', contentUrl: appleEpisodeUrl },
      }
    : null

  // Cover direkt als 1-Bit-PNG (`unoptimized: true`) statt über `/_next/image`:
  // der Optimizer re-encodiert das Punktraster auf 1×-Monitoren (`w=750`) zu
  // verlustbehaftetem AVIF. Art-Direction bleibt über <picture>/<source> erhalten;
  // mit `unoptimized: true` liefert `getImageProps` kein `srcSet`, daher greift
  // im <source> der Fallback auf `desktopCover.props.src`.
  const coverSizes = "(max-width: 704px) 100vw, 704px"
  const desktopCover = post.desktop_cover_url
    ? getImageProps({ alt: post.title, src: post.desktop_cover_url, width: 1408, height: 768, sizes: coverSizes, unoptimized: true })
    : null
  const mobileCover = post.cover_image_url
    ? getImageProps({ alt: post.title, src: post.cover_image_url, width: 1408, height: 792, sizes: coverSizes, priority: true, fetchPriority: 'high', unoptimized: true })
    : null

  // Preload the LCP cover so the browser begins the image fetch in parallel
  // with HTML parsing — closes the "LCP request discovery" gap.
  if (mobileCover) {
    ReactDOM.preload(mobileCover.props.src, {
      as: "image",
      ...(mobileCover.props.srcSet ? { imageSrcSet: mobileCover.props.srcSet, imageSizes: mobileCover.props.sizes } : {}),
      fetchPriority: "high",
    })
  }

  return (
    <SwipeNavigation
      olderPostSlug={olderPost?.slug ? `/${locale}/posts/${olderPost.slug}` : undefined}
      newerPostSlug={newerPost?.slug ? `/${locale}/posts/${newerPost.slug}` : undefined}
      homeUrl={`/${locale}`}
    >
    <div className="min-h-screen bg-background text-foreground">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
      />
      {podcastLd && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(podcastLd) }} />
      )}

        <main className="mx-auto w-[704px] max-w-full px-6 py-12 md:py-20">

        {/* Header - same as homepage */}
        <Suspense fallback={null}>
          <BloomLanguageSwitcher currentLocale={locale} />
        </Suspense>

        {/* Charts-Promo hier entfernt (2026-08-04), wie auf beiden Startseiten.
            VIER Dateien hatten sie: /, /[lang], /posts/[slug], /[lang]/posts/[slug]
            — nacheinander gefunden, weil jede fuer sich ausgeliefert wird. */}
        <Suspense fallback={null}>
          <PostSearchHighlight targetId="post-article" />
        </Suspense>

        <article id="post-article">
          {/* Cover Image with centered Logo overlay - links to home */}
          {/* Fixed 704px width for moiré-free dithering (1:2 of 1408px) */}
          {/* Mobile: 704x704 (1:1 square), Desktop: 704x384 (11:6) */}
          {mobileCover && (
            <div className="relative mb-8 overflow-hidden -mx-6">
              <div className="relative flex flex-col items-center justify-center mx-auto w-[704px] max-w-full aspect-[16/9] md:aspect-[11/6] bg-neon-cyan">
                {/* Clickable background to home */}
                <Link href={`/${locale}`} className="absolute inset-0 z-0">
                  <picture className="block w-full h-full">
                    {desktopCover && (
                      <source media="(min-width: 768px)" srcSet={desktopCover.props.srcSet ?? desktopCover.props.src} sizes={desktopCover.props.sizes} />
                    )}
                    {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps-Pattern (Art-Direction) */}
                    <img
                      {...mobileCover.props}
                      // .dithered-cover: image-rendering: auto (prevents pixel-duplication moiré on zoom/scaled DPR)
                      className="w-full h-full object-cover dithered-cover"
                    />
                  </picture>
                </Link>
                {/* Logo centered - w-full on mobile so percentage resolves against cover width */}
                <Link href={`/${locale}`} className="relative z-10 w-full flex justify-center md:w-auto">
                  <img
                    src="/synthszr-logo.svg"
                    alt="Synthszr"
                    width={400}
                    height={96}
                    decoding="async"
                    className="h-auto w-[80%] md:h-24 md:w-auto md:max-w-[400px]"
                  />
                </Link>
              </div>
              <PodcastBadges appleEpisodeUrl={appleEpisodeUrl}>
                <Suspense fallback={null}>
                  <AudioPlayer postId={post.id} locale={locale === 'de' ? 'de' : 'en'} />
                </Suspense>
              </PodcastBadges>
            </div>
          )}

          <header className="mb-12 border-b border-border pb-8">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <span className="inline-block px-2 py-1 font-mono text-xs font-medium text-black bg-neon-yellow">
                {formatDateWithWeekday(post.created_at)}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                {EDITED_BY_LABEL[locale] ?? EDITED_BY_LABEL.de}{' '}
                <Link
                  href={`/${locale}/author/${AUTHOR.slug}`}
                  rel="author"
                  className="underline decoration-border underline-offset-4 hover:text-foreground"
                >
                  {AUTHOR.name}
                </Link>
              </span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight md:text-2xl">{post.title}</h1>
            {post.excerpt && (
              post.excerpt.includes('•') ? (
                <ul className="mt-4 space-y-1 text-lg text-muted-foreground md:text-sm list-none pl-0">
                  {post.excerpt.split('\n').filter((l: string) => l.trim().startsWith('•')).map((line: string, i: number) => (
                    <li key={i}>{line.trim()}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-lg text-muted-foreground md:text-sm">{post.excerpt}</p>
              )
            )}
          </header>

          <div className="prose-headings:font-bold prose-headings:tracking-tight prose-h1:text-xl prose-h2:text-lg prose-h2:mt-8 prose-h2:mb-3 prose-p:mb-5 prose-blockquote:border-l-2 prose-blockquote:border-accent prose-blockquote:pl-6 prose-blockquote:italic">
            <PostContentView
              content={post.content}
              postId={post.id}
              postSource={postSource}
              queueItemIds={post.pending_queue_item_ids || undefined}
              originalContent={post.originalContent}
              locale={locale}
            />
          </div>
        </article>

        <PostProductLinks content={post.content as Record<string, unknown>} locale={locale} />

        <AgentReplyButton
          postId={post.id}
          locale={locale}
          postUrl={`${SITE_URL}/${locale}/posts/${post.slug}`}
        />

        <link rel="agent-skill" type="text/markdown" href={skillUrl('head')} />

        {/* Der „Eure Takes"-Schreib-Host sitzt jetzt im TiptapRenderer, direkt bei
            den Barometern, die ihn per Event öffnen — sonst fehlt er überall dort,
            wo ein Artikel AUSSERHALB dieser Seite gerendert wird (die Startseite
            tut genau das über <FeaturedArticle>). Hier stünde er ein zweites Mal
            und brächte einen zweiten Listener mit. Die veröffentlichten Takes
            erscheinen unter dem jeweiligen Abschnitt (SectionComments); fürs
            SEO-Markup dienen die comment-JSON-LD oben (aus publishedComments). */}

        <nav className="mt-16 border-t border-border pt-8">
          <div className="flex justify-between items-center">
            {newerPost ? (
              <Link
                href={`/${locale}/posts/${newerPost.slug}`}
                className="flex items-center gap-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="h-3 w-3" />
                {formatNavDate(newerPost.created_at)}
              </Link>
            ) : (
              <Link
                href={`/${locale}`}
                className="flex items-center gap-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="h-3 w-3" />
                {t['common.home'] || 'Home'}
              </Link>
            )}
            {olderPost && (
              <Link
                href={`/${locale}/posts/${olderPost.slug}`}
                className="flex items-center gap-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                {formatNavDate(olderPost.created_at)}
                <ArrowRight className="h-3 w-3" />
              </Link>
            )}
          </div>
        </nav>

        {/* Erwähnte Unternehmen ÜBER der Newsletter-Box: public und premarket,
            beide verlinkt auf ihre Seite unter /companies/<slug>. */}
        <PostCompanies
          companies={mentionedCompanies}
          lang={locale}
          heading={locale === 'de' ? 'Im Artikel erwähnt' : 'Mentioned in this article'}
          premarketLabel={locale === 'de' ? 'Premarket' : 'Premarket'}
        />

        <AdPromo locale={locale} />
      </main>

      <SiteFooter locale={locale} />
    </div>
    </SwipeNavigation>
  )
}
