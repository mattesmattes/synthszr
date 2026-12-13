import Link from 'next/link'
import { Suspense } from 'react'
import { FooterBrands } from './footer-brands'
import { LanguageSwitcher } from './language-switcher'
import { Newsletter } from './newsletter'
import { getTranslations } from '@/lib/i18n/get-translations'
import type { LanguageCode } from '@/lib/types'
import type { ActiveLanguage } from '@/lib/i18n/active-languages'
import { agentReadingCopy } from '@/lib/agents/reading'
import { AUTHOR } from '@/lib/data/author'

/** Vollständiger Seiten-Footer (wie auf /home): Newsletter-Anmeldung + Brand-Footer
 *  mit Sprach-Switcher und rechtlichen Links. */
export async function SiteFooter({ locale, showNewsletter = true, languages }: { locale: string; showNewsletter?: boolean; languages?: ActiveLanguage[] }) {
  const t = await getTranslations(locale as LanguageCode)
  return (
    <>
      {showNewsletter && <Newsletter locale={locale as LanguageCode} />}
      <footer className="border-t border-border mt-12">
        <div className="mx-auto w-[704px] max-w-full px-6 py-12">
          <div className="flex flex-col items-center gap-6">
            <FooterBrands />
            <div className="flex flex-wrap items-center justify-center gap-6 text-xs">
              <Suspense fallback={null}>
                <LanguageSwitcher currentLocale={locale as LanguageCode} languages={languages} />
              </Suspense>
              <Link href={`/${locale}/rankings`} className="hover:text-accent transition-colors">
                Charts
              </Link>
              <Link href={`/${locale}/rankings/reports`} className="hover:text-accent transition-colors">
                Reports
              </Link>
              <Link href={`/${locale}/stocks`} className="hover:text-accent transition-colors">
                Stocks
              </Link>
              <Link href={`/${locale}/companies`} className="hover:text-accent transition-colors">
                Companies
              </Link>
              <Link href={`/${locale}/glossary`} className="hover:text-accent transition-colors">
                {t['nav.glossary']}
              </Link>
              <a href={`/${locale}/sources`} className="hover:text-accent transition-colors">
                {t['footer.sources'] || 'Sources'}
              </a>
              <Link href={`/${locale}/author/${AUTHOR.slug}`} className="hover:text-accent transition-colors">
                {AUTHOR.name}
              </Link>
              <Link href={`/${locale}/agents`} className="hover:text-accent transition-colors">
                {agentReadingCopy(locale).navLabel}
              </Link>
              <Link href={`/${locale}/impressum`} className="hover:text-accent transition-colors">
                Imprint
              </Link>
              <Link href={`/${locale}/datenschutz`} className="hover:text-accent transition-colors">
                Privacy
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </>
  )
}
