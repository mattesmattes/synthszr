/**
 * Curated WebCrawl v2 Watchlist & Supabase persistence helpers.
 *
 * Seeded from the 6,508 historical `daily_repo` webcrawl rows (excluding
 * Dev.to / HackerNoon tutorial spam) plus high-signal primary AI labs and
 * Stage-3 interactive dashboards (Artificial Analysis, OpenRouter).
 */

import type { createAdminClient } from '@/lib/supabase/admin'
import type { ExaRadarConfig, WebcrawlRunReport, WebcrawlSource } from '@/lib/webcrawl/types'

type AdminClient = ReturnType<typeof createAdminClient>

export const WEBCRAWL_SOURCES_SETTING_KEY = 'webcrawl_sources'
export const WEBCRAWL_LAST_RUN_SETTING_KEY = 'webcrawl_last_run'
export const WEBCRAWL_EXA_CONFIG_KEY = 'webcrawl_exa_config'

export const DEFAULT_WEBCRAWL_SOURCES: WebcrawlSource[] = [
  // ── Primary AI Labs (enabled) ──────────────────────────────────────────────
  {
    id: 'openai-news',
    name: 'OpenAI News',
    url: 'https://openai.com/news/',
    feedUrl: 'https://openai.com/news/rss.xml',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Modell-Releases, API-/Preis-Änderungen, Sicherheitsberichte, Enterprise-News',
    maxItemsPerRun: 5,
    historicalCount: 2,
  },
  {
    id: 'anthropic-news',
    name: 'Anthropic News',
    url: 'https://www.anthropic.com/news',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Claude-Releases, Research-Paper, Safety-Berichte, Partnerschaften, Politik',
    maxItemsPerRun: 5,
    historicalCount: 2,
  },
  {
    id: 'google-ai-blog',
    name: 'Google AI Blog',
    url: 'https://blog.google/technology/ai/',
    feedUrl: 'https://blog.google/technology/ai/rss/',
    category: 'primary_lab',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Gemini, AI-Produkt-Updates, Cloud/Vertex-KI, Infrastruktur',
    maxItemsPerRun: 5,
  },
  {
    id: 'deepmind-blog',
    name: 'Google DeepMind',
    url: 'https://deepmind.google/discover/blog/',
    feedUrl: 'https://deepmind.google/blog/rss.xml',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Frontier-Forschung, neue DeepMind-Modelle, Wissenschafts-KI',
    maxItemsPerRun: 4,
  },
  {
    id: 'nvidia-ai-blog',
    name: 'NVIDIA AI Blog',
    url: 'https://blogs.nvidia.com/blog/category/deep-learning/',
    feedUrl: 'https://blogs.nvidia.com/feed/',
    category: 'primary_lab',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'GPUs, Inferenz, Rechenzentren, Enterprise-KI — keine reinen Gaming-/Marketing-Posts',
    maxItemsPerRun: 4,
    historicalCount: 43,
  },
  {
    id: 'microsoft-ai-blog',
    name: 'Microsoft AI Blog',
    url: 'https://blogs.microsoft.com/ai/',
    feedUrl: 'https://blogs.microsoft.com/ai/feed/',
    category: 'primary_lab',
    tier: 'firecrawl',
    enabled: true,
    topicHint: 'Copilot, AI-Plattform, Infrastruktur, Produkt-Updates',
    maxItemsPerRun: 4,
    historicalCount: 25,
  },
  {
    id: 'azure-ai-blog',
    name: 'Azure AI Blog',
    url: 'https://azure.microsoft.com/en-us/blog/category/ai-machine-learning/',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Relevante Modell-/Plattform-Ankündigungen auf Azure — keine Einsteiger-Tutorials',
    maxItemsPerRun: 3,
    historicalCount: 19,
  },
  {
    id: 'aws-ml-blog',
    name: 'AWS Machine Learning Blog',
    url: 'https://aws.amazon.com/blogs/machine-learning/',
    feedUrl: 'https://aws.amazon.com/blogs/machine-learning/feed/',
    category: 'primary_lab',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Bedrock, Trainium/Inferentia, neue Foundation-Modelle auf AWS — keine Einsteiger-Tutorials',
    maxItemsPerRun: 3,
  },
  {
    id: 'github-blog-ai',
    name: 'GitHub Blog (AI & ML)',
    url: 'https://github.blog/ai-and-ml/',
    feedUrl: 'https://github.blog/ai-and-ml/feed/',
    category: 'primary_lab',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Copilot, Coding-Agenten, Entwickler-Tools mit KI-Kern',
    maxItemsPerRun: 3,
    historicalCount: 8,
  },
  {
    id: 'huggingface-blog',
    name: 'Hugging Face Blog',
    url: 'https://huggingface.co/blog',
    feedUrl: 'https://huggingface.co/blog/feed.xml',
    category: 'primary_lab',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Open-Weight-Releases, Benchmarks, Inferenz-Ökosystem — keine Nischen-Tutorials',
    maxItemsPerRun: 4,
  },
  {
    id: 'mistral-news',
    name: 'Mistral AI News',
    url: 'https://mistral.ai/news/',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Neue Mistral-Modelle, API-Updates, europäische KI-Infrastruktur',
    maxItemsPerRun: 4,
  },
  {
    id: 'meta-ai-blog',
    name: 'Meta AI Blog',
    url: 'https://ai.meta.com/blog/',
    category: 'primary_lab',
    tier: 'firecrawl',
    enabled: true,
    topicHint: 'Llama/Muse-Releases, Multimodal-KI, Open-Source-Forschung',
    maxItemsPerRun: 4,
  },
  {
    id: 'xai-news',
    name: 'xAI News',
    url: 'https://x.ai/news',
    category: 'primary_lab',
    tier: 'firecrawl',
    enabled: true,
    topicHint: 'Grok-Releases, API-Preise, Rechenzentren',
    maxItemsPerRun: 4,
  },
  {
    id: 'qwen-blog',
    name: 'Qwen Blog',
    url: 'https://qwenlm.github.io/blog/',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Neue Qwen-Open-Weight-Modelle und Benchmarks',
    maxItemsPerRun: 3,
    historicalCount: 1,
  },
  {
    id: 'cohere-blog',
    name: 'Cohere Blog',
    url: 'https://cohere.com/blog',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Neue Cohere-Modelle, Enterprise-KI, Retrieval/Rerank, API-Updates',
    maxItemsPerRun: 3,
  },
  {
    id: 'perplexity-hub',
    name: 'Perplexity Hub',
    url: 'https://www.perplexity.ai/hub',
    category: 'primary_lab',
    tier: 'firecrawl',
    enabled: true,
    topicHint: 'Perplexity-Produktlaunches, Search/Agent-Features, Partnerschaften, Finanzierung',
    maxItemsPerRun: 3,
  },
  {
    id: 'cursor-blog',
    name: 'Cursor Blog',
    url: 'https://cursor.com/blog',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Coding-Agenten, neue Cursor-Features, eigene Modelle und Benchmarks',
    maxItemsPerRun: 3,
  },
  {
    id: 'runway-news',
    name: 'Runway News',
    url: 'https://runway.com/news',
    sitemapUrl: 'https://runway.com/sitemap-sanity.xml',
    category: 'primary_lab',
    tier: 'auto',
    enabled: true,
    topicHint: 'Neue Video-/World-Models, Produktions-Partnerschaften, API-Releases',
    maxItemsPerRun: 3,
  },
  {
    id: 'elevenlabs-blog',
    name: 'ElevenLabs Blog',
    url: 'https://elevenlabs.io/blog',
    feedUrl: 'https://elevenlabs.io/blog/rss.xml',
    category: 'primary_lab',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Voice-/Realtime-KI-Modelle, API-Updates, Enterprise-Rollouts, Finanzierungen',
    maxItemsPerRun: 3,
  },

  // ── Research & Independent Voices ──────────────────────────────────────────
  {
    id: 'simon-willison',
    name: 'Simon Willison',
    url: 'https://simonwillison.net/',
    feedUrl: 'https://simonwillison.net/atom/everything/',
    category: 'research',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Substanzielle KI-/LLM-Analysen, Sicherheits-Befunde, Tool-Bewertungen — keine kurzen Link-Snippets',
    maxItemsPerRun: 4,
    historicalCount: 3,
  },
  {
    id: 'epoch-ai',
    name: 'Epoch AI',
    url: 'https://epoch.ai/blog',
    category: 'research',
    tier: 'auto',
    enabled: true,
    topicHint: 'Compute-Trends, Training-Skalierung, KI-Ökonomie, Benchmarks',
    maxItemsPerRun: 3,
    historicalCount: 1,
  },
  {
    id: 'semianalysis',
    name: 'SemiAnalysis',
    url: 'https://newsletter.semianalysis.com/',
    feedUrl: 'https://newsletter.semianalysis.com/feed',
    category: 'research',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Halbleiter, KI-Rechenzentren, GPU-Supply-Chain, Training-/Inferenz-Ökonomie',
    maxItemsPerRun: 3,
  },
  {
    id: 'stratechery',
    name: 'Stratechery',
    url: 'https://stratechery.com/',
    feedUrl: 'https://stratechery.com/feed/',
    category: 'research',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Strategische Tech-/KI-Analysen, Plattform-Ökonomie, Big-Tech-Wettbewerb',
    maxItemsPerRun: 3,
  },
  {
    id: 'import-ai',
    name: 'Import AI (Jack Clark)',
    url: 'https://importai.substack.com/',
    feedUrl: 'https://importai.substack.com/feed',
    category: 'research',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Frontier-KI-Forschung, Safety, Benchmarks, KI-Politik',
    maxItemsPerRun: 2,
  },
  {
    id: 'synced-review',
    name: 'Synced AI Review',
    url: 'https://syncedreview.com/',
    feedUrl: 'https://syncedreview.com/feed/',
    category: 'research',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Wichtige KI-Forschung, chinesische & globale Modell-Releases',
    maxItemsPerRun: 3,
    historicalCount: 18,
  },
  {
    id: 'webkit-blog',
    name: 'WebKit Blog',
    url: 'https://webkit.org/blog/',
    feedUrl: 'https://webkit.org/blog/feed/',
    category: 'research',
    tier: 'rss_sitemap',
    enabled: false,
    topicHint: 'Nur Web-/Browser-Standards mit Relevanz für KI-Agenten oder Sicherheit',
    maxItemsPerRun: 2,
    historicalCount: 1,
  },

  // ── Tech & AI Publications (mined from historical daily_repo) ──────────────
  {
    id: 'venturebeat-ai',
    name: 'VentureBeat AI',
    url: 'https://venturebeat.com/category/ai/',
    feedUrl: 'https://venturebeat.com/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Enterprise-KI, Modell-Benchmarks, Produkt-Releases',
    maxItemsPerRun: 5,
    historicalCount: 111,
  },
  {
    id: 'arstechnica-ai',
    name: 'Ars Technica AI',
    url: 'https://arstechnica.com/ai/',
    feedUrl: 'https://feeds.arstechnica.com/arstechnica/index',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur KI-, Halbleiter-, Security- und Regulierungs-Artikel',
    maxItemsPerRun: 4,
    historicalCount: 120,
  },
  {
    id: 'techcrunch-ai',
    name: 'TechCrunch AI',
    url: 'https://techcrunch.com/category/artificial-intelligence/',
    feedUrl: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'AI-Startups, Funding, Produkt-Launches, Politik',
    maxItemsPerRun: 5,
    historicalCount: 147,
  },
  {
    id: 'thenextweb-neural',
    name: 'The Next Web (Neural)',
    url: 'https://thenextweb.com/neural',
    feedUrl: 'https://thenextweb.com/feed',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Europäische KI-News, Politik, Startups — keine PR-Listicles',
    maxItemsPerRun: 3,
    historicalCount: 118,
  },
  {
    id: 'geekwire-ai',
    name: 'GeekWire AI',
    url: 'https://www.geekwire.com/ai/',
    feedUrl: 'https://www.geekwire.com/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Microsoft, Amazon, OpenAI-Ökosystem, Enterprise-KI',
    maxItemsPerRun: 3,
    historicalCount: 98,
  },
  {
    id: 'hacker-news-ai',
    name: 'Hacker News (Top)',
    url: 'https://news.ycombinator.com/',
    feedUrl: 'https://hnrss.org/frontpage?points=120',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur AI-/LLM-/Agenten-/Security-Meldungen mit echter Substanz, keine Show-HN-Mini-Toys',
    maxItemsPerRun: 4,
    historicalCount: 128,
  },
  {
    id: 'the-information',
    name: 'The Information',
    url: 'https://www.theinformation.com/',
    feedUrl: 'https://www.theinformation.com/feed',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Exklusive KI-/Tech-Wirtschaftsnews, Umsätze, Finanzierungen, Personalien — nur mit echter Substanz im Feed/Auszug',
    maxItemsPerRun: 4,
  },
  {
    id: 'reuters-tech',
    name: 'Reuters Technology',
    url: 'https://www.reuters.com/technology/',
    category: 'publication',
    tier: 'firecrawl',
    enabled: true,
    topicHint: 'Nur KI-, Chip-, Cloud-, M&A- und Regulierungs-Meldungen',
    maxItemsPerRun: 4,
  },
  {
    id: 'bloomberg-tech',
    name: 'Bloomberg Technology',
    url: 'https://www.bloomberg.com/technology',
    feedUrl: 'https://feeds.bloomberg.com/technology/news.rss',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur KI-, Halbleiter-, Kapitalmarkt-, Big-Tech- und Regulierungs-Meldungen',
    maxItemsPerRun: 4,
  },
  {
    id: 'ft-ai',
    name: 'Financial Times AI',
    url: 'https://www.ft.com/artificial-intelligence',
    feedUrl: 'https://www.ft.com/artificial-intelligence?format=rss',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'KI-Wirtschaft, Kapitalmärkte, Geopolitik, Regulierung und Big Tech',
    maxItemsPerRun: 4,
  },
  {
    id: 'handelsblatt-tech',
    name: 'Handelsblatt Technologie',
    url: 'https://www.handelsblatt.com/technik/ki/',
    feedUrl: 'https://www.handelsblatt.com/contentexport/feed/technologie',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur relevante KI-, Cloud-, Chip-, Digitalpolitik- und Enterprise-Wirtschaftsnews',
    maxItemsPerRun: 4,
  },
  {
    id: 'heise-online',
    name: 'Heise Online',
    url: 'https://www.heise.de/thema/Kuenstliche-Intelligenz',
    feedUrl: 'https://www.heise.de/rss/heise-atom.xml',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur substanzielle KI-, Security-, Infrastruktur- und Regulierungs-Meldungen — keine Schnäppchen, Tests oder Consumer-Tipps',
    maxItemsPerRun: 4,
  },
  {
    id: 't3n',
    name: 't3n',
    url: 'https://t3n.de/tag/ki/',
    feedUrl: 'https://t3n.de/rss.xml',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur substanzielle KI-/Digitalwirtschafts- und Produkt-News — keine Ratgeber, Listicle- oder Deal-Artikel',
    maxItemsPerRun: 3,
  },
  {
    id: 'mit-tech-review-ai',
    name: 'MIT Technology Review',
    url: 'https://www.technologyreview.com/topic/artificial-intelligence/',
    feedUrl: 'https://www.technologyreview.com/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur KI-, Halbleiter-, Biotech-KI- und Regulierungs-Beiträge mit Substanz',
    maxItemsPerRun: 4,
  },
  {
    id: 'wired-ai',
    name: 'WIRED AI',
    url: 'https://www.wired.com/tag/artificial-intelligence/',
    feedUrl: 'https://www.wired.com/feed/tag/ai/latest/rss',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'KI-Industrie, Modelle, Security, Regulierung und Big Tech',
    maxItemsPerRun: 4,
  },
  {
    id: 'the-verge-ai',
    name: 'The Verge AI',
    url: 'https://www.theverge.com/ai-artificial-intelligence',
    feedUrl: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'KI-Produktlaunches, Plattform-Updates, Politik — keine reinen Gadget-Deals',
    maxItemsPerRun: 4,
  },
  {
    id: 'the-decoder',
    name: 'The Decoder',
    url: 'https://the-decoder.com/',
    feedUrl: 'https://the-decoder.com/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Neue KI-Modelle, Studien, Benchmarks und Unternehmensnews',
    maxItemsPerRun: 4,
  },
  {
    id: 'cnbc-tech',
    name: 'CNBC Technology',
    url: 'https://www.cnbc.com/technology/',
    feedUrl: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=19854910',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: true,
    topicHint: 'Nur KI-, Halbleiter-, Cloud-, Kapitalmarkt- und M&A-Meldungen',
    maxItemsPerRun: 4,
  },
  {
    id: '9to5google',
    name: '9to5Google',
    url: 'https://9to5google.com/',
    feedUrl: 'https://9to5google.com/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: false,
    topicHint: 'Nur AI-/Gemini-/Android-KI-Meldungen, keine reinen Hardware-/Deal-News',
    maxItemsPerRun: 3,
    historicalCount: 175,
  },
  {
    id: '9to5mac',
    name: '9to5Mac',
    url: 'https://9to5mac.com/',
    feedUrl: 'https://9to5mac.com/feed/',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: false,
    topicHint: 'Nur Apple Intelligence / Siri / Foundation-Model-News',
    maxItemsPerRun: 3,
    historicalCount: 93,
  },
  {
    id: 'macrumors',
    name: 'MacRumors',
    url: 'https://www.macrumors.com/',
    feedUrl: 'https://feeds.macrumors.com/MacRumors-All',
    category: 'publication',
    tier: 'rss_sitemap',
    enabled: false,
    topicHint: 'Nur Apple AI / Siri / Foundation-Model-News',
    maxItemsPerRun: 3,
    historicalCount: 240,
  },
  {
    id: 'abduzeedo',
    name: 'Abduzeedo',
    url: 'https://abduzeedo.com/',
    feedUrl: 'https://abduzeedo.com/rss.xml',
    category: 'design',
    tier: 'rss_sitemap',
    enabled: false,
    topicHint: 'Nur Beiträge zu KI-Design-Workflows, Produktdesign & Interface-Trends',
    maxItemsPerRun: 2,
    historicalCount: 24,
  },

  // ── Stage 3: Interactive Dashboards (Local Mac Playwright + Claude Vision) ─
  {
    id: 'artificial-analysis',
    name: 'Artificial Analysis Leaderboard',
    url: 'https://artificialanalysis.ai/leaderboards/models',
    category: 'dashboard',
    tier: 'browser_agent',
    enabled: true,
    topicHint: 'Neue Top-Modelle, Preis-/Geschwindigkeits-Durchbrüche oder signifikante Ranglisten-Sprünge',
    maxItemsPerRun: 2,
  },
  {
    id: 'openrouter-rankings',
    name: 'OpenRouter Rankings',
    url: 'https://openrouter.ai/rankings',
    category: 'dashboard',
    tier: 'browser_agent',
    enabled: true,
    topicHint: 'Auffällige Marktanteils-Verschiebungen bei LLM-Token-Volumen oder neue Aufsteiger-Modelle',
    maxItemsPerRun: 2,
  },
]

export const DEFAULT_EXA_CONFIG: ExaRadarConfig = {
  enabled: false,
  queries: [
    {
      id: 'foundation-models',
      label: 'Foundation Model Releases & Pricing',
      query: 'major new AI foundation model release API pricing benchmark announcement',
      enabled: true,
    },
    {
      id: 'enterprise-agents-security',
      label: 'Enterprise AI Agents & Security',
      query: 'enterprise AI agent deployment vulnerability prompt injection security report',
      enabled: true,
    },
    {
      id: 'eu-ai-sovereign',
      label: 'European AI Regulation & Sovereign AI',
      query: 'EU AI Act enforcement European sovereign AI model Mistral funding regulation',
      enabled: true,
    },
  ],
  lastRunAt: null,
  lastKeptCount: 0,
}

export async function loadWebcrawlSources(supabase: AdminClient): Promise<WebcrawlSource[]> {
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', WEBCRAWL_SOURCES_SETTING_KEY)
    .maybeSingle()

  if (Array.isArray(data?.value) && data.value.length > 0) {
    return data.value as WebcrawlSource[]
  }
  return DEFAULT_WEBCRAWL_SOURCES.map((s) => ({ ...s }))
}

export async function saveWebcrawlSources(
  supabase: AdminClient,
  sources: WebcrawlSource[],
): Promise<void> {
  const { error } = await supabase
    .from('settings')
    .upsert({ key: WEBCRAWL_SOURCES_SETTING_KEY, value: sources }, { onConflict: 'key' })
  if (error) {
    throw new Error(`Fehler beim Speichern von webcrawl_sources: ${error.message}`)
  }
}

export async function updateSourceRunStats(
  supabase: AdminClient,
  updates: Array<{
    sourceId: string
    lastCheckedAt: string
    lastStatus: 'ok' | 'empty' | 'error'
    lastError?: string | null
    lastArticlesFound: number
    lastArticlesKept: number
  }>,
): Promise<void> {
  if (updates.length === 0) return
  const sources = await loadWebcrawlSources(supabase)
  const byId = new Map(updates.map((u) => [u.sourceId, u]))
  let changed = false

  const next = sources.map((source) => {
    const upd = byId.get(source.id)
    if (!upd) return source
    changed = true
    return {
      ...source,
      lastCheckedAt: upd.lastCheckedAt,
      lastStatus: upd.lastStatus,
      lastError: upd.lastError ?? null,
      lastArticlesFound: upd.lastArticlesFound,
      lastArticlesKept: upd.lastArticlesKept,
    }
  })

  if (changed) {
    await saveWebcrawlSources(supabase, next)
  }
}

export async function loadLastWebcrawlRun(supabase: AdminClient): Promise<WebcrawlRunReport | null> {
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', WEBCRAWL_LAST_RUN_SETTING_KEY)
    .maybeSingle()

  return (data?.value as WebcrawlRunReport | null) ?? null
}

export async function saveLastWebcrawlRun(
  supabase: AdminClient,
  report: WebcrawlRunReport,
): Promise<void> {
  const { error } = await supabase
    .from('settings')
    .upsert({ key: WEBCRAWL_LAST_RUN_SETTING_KEY, value: report }, { onConflict: 'key' })
  if (error) {
    console.warn('[WebCrawl v2] Konnte last_run nicht speichern:', error.message)
  }
}

export async function loadExaRadarConfig(supabase: AdminClient): Promise<ExaRadarConfig> {
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', WEBCRAWL_EXA_CONFIG_KEY)
    .maybeSingle()

  if (data?.value && typeof data.value === 'object') {
    const raw = data.value as Partial<ExaRadarConfig>
    return {
      enabled: Boolean(raw.enabled),
      queries: Array.isArray(raw.queries) ? raw.queries : DEFAULT_EXA_CONFIG.queries,
      lastRunAt: raw.lastRunAt ?? null,
      lastKeptCount: typeof raw.lastKeptCount === 'number' ? raw.lastKeptCount : 0,
    }
  }
  return { ...DEFAULT_EXA_CONFIG, queries: DEFAULT_EXA_CONFIG.queries.map((q) => ({ ...q })) }
}

export async function saveExaRadarConfig(
  supabase: AdminClient,
  config: ExaRadarConfig,
): Promise<void> {
  const { error } = await supabase
    .from('settings')
    .upsert({ key: WEBCRAWL_EXA_CONFIG_KEY, value: config }, { onConflict: 'key' })
  if (error) {
    throw new Error(`Fehler beim Speichern von webcrawl_exa_config: ${error.message}`)
  }
}
