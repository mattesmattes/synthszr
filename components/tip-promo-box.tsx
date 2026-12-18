import type { TipPromo } from '@/lib/tip-promos/types'
import { sanitizeAdminHtml } from '@/lib/security/sanitize-html'
import { PodcastPromoBadges } from '@/components/podcast-badges'
import { applyDateToHeadline } from '@/lib/tip-promos/headline'
import { resolveTipPromoWebLink } from '@/lib/tip-promos/link'

interface TipPromoBoxProps {
  promo: TipPromo
  /** Render as an inline inline-ad within article flow (no outer margin). */
  inline?: boolean
}

/**
 * The "Tipp des Tages" box — a small text-only card with a configurable
 * gradient background, shown inside the first article of a post just
 * before the Synthszr Take. Typography inherits article body size.
 */
export function TipPromoBox({ promo, inline = false }: TipPromoBoxProps) {
  const gradient = `linear-gradient(${promo.gradient_direction}, ${promo.gradient_from}, ${promo.gradient_to})`
  const isPodcast = promo.type === 'podcast' && !!promo.podcast
  const hasCta = !isPodcast && promo.link_url && promo.cta_label
  const { href: resolvedHref, isExternal } = hasCta
    ? resolveTipPromoWebLink(promo.link_url || '')
    : { href: '', isExternal: false }

  return (
    <div
      className={`rounded-xl px-4 py-3 ${inline ? 'my-4' : 'my-6'} text-center`}
      style={{ background: gradient, color: promo.text_color }}
    >
      <div className="font-bold tracking-widest uppercase text-xs mb-1">
        {isPodcast ? applyDateToHeadline(promo.headline) : promo.headline}
      </div>

      {isPodcast ? (
        <>
          <div className="font-bold leading-snug">{promo.podcast!.episodeTitle}</div>
          {promo.podcast!.episodeSubtitle && (
            <div className="leading-snug mt-0.5">{promo.podcast!.episodeSubtitle}</div>
          )}
          <PodcastPromoBadges appleUrl={promo.podcast!.appleUrl} />
        </>
      ) : (
        <div
          className="leading-snug"
          dangerouslySetInnerHTML={{ __html: sanitizeAdminHtml(promo.body) }}
        />
      )}

      {hasCta && (
        <a
          href={resolvedHref}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noopener noreferrer' : undefined}
          className="mt-2 inline-block text-sm font-semibold underline underline-offset-2 hover:opacity-80 transition-opacity"
          style={{ color: promo.text_color }}
        >
          {promo.cta_label}
        </a>
      )}
    </div>
  )
}
