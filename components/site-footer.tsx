import Link from 'next/link'
import { Suspense } from 'react'
import { FooterBrands } from './footer-brands'
import { LanguageSwitcher } from './language-switcher'
import { Newsletter } from './newsletter'
import { getTranslations } from '@/lib/i18n/get-translations'
import type { LanguageCode } from '@/lib/types'
import type { ActiveLanguage } from '@/lib/i18n/active-languages'
import { agentReadingCopy } from '@/lib/agents/reading'

const LINK = 'inline-flex min-h-[44px] items-center transition-colors hover:text-foreground'

/** Vollständiger Seiten-Footer (wie auf /home): Newsletter-Anmeldung + Brand-Footer
 *  mit Sprach-Switcher und rechtlichen Links. Das Band sieht aus wie auf codecrash.ai
 *  und ist in beiden Themes dunkel: `dark` gibt allem darin die hellen Töne.
 *  Bis 559 px stehen die Marken im 2×2-Raster (`.footer-brands` in globals.css);
 *  das Band hat dort Seitenrand und Abstände der Vorlage (28 px oben, 20 px zu
 *  den Links), damit die Zellen so breit sind wie auf codecrash.ai. */
export async function SiteFooter({ locale, showNewsletter = true, languages }: { locale: string; showNewsletter?: boolean; languages?: ActiveLanguage[] }) {
  const t = await getTranslations(locale as LanguageCode)
  return (
    <>
      {showNewsletter && <Newsletter locale={locale as LanguageCode} />}
      {/* sticky + top-[100vh]: auf kurzen Seiten rutscht das Band an den unteren Rand,
          sonst stünde darunter ein heller Streifen. */}
      <footer className="dark sticky top-[100vh] mt-12 border-t border-[#232327] bg-[#0a0a0c] text-[#a1a1a6]">
        <div className="mx-auto max-w-[1240px] px-6 pt-[26px] pb-[34px] [@media(max-width:559px)]:px-[clamp(20px,5vw,72px)] [@media(max-width:559px)]:pt-7">
          <div className="flex flex-col items-center gap-3.5 [@media(max-width:559px)]:gap-5">
            <FooterBrands />
            <div className="flex flex-wrap items-center justify-center gap-x-7 text-sm">
              <Suspense fallback={null}>
                <LanguageSwitcher currentLocale={locale as LanguageCode} languages={languages} />
              </Suspense>
              <Link href={`/${locale}/rankings`} className={LINK}>
                Charts
              </Link>
              <Link href={`/${locale}/rankings/reports`} className={LINK}>
                Reports
              </Link>
              <Link href={`/${locale}/stocks`} className={LINK}>
                Stocks
              </Link>
              <Link href={`/${locale}/companies`} className={LINK}>
                Companies
              </Link>
              <Link href={`/${locale}/glossary`} className={LINK}>
                {t['nav.glossary']}
              </Link>
              <Link href={`/${locale}/agents`} className={LINK}>
                {agentReadingCopy(locale).navLabel}
              </Link>
              <Link href={`/${locale}/impressum`} className={LINK}>
                Imprint
              </Link>
              <Link href={`/${locale}/datenschutz`} className={LINK}>
                Privacy
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </>
  )
}
