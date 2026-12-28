import pairs from './title-pairs.json'

// Fixed URL pairs [current, legacy] per language. Keep stable during the test,
// including across ISR refreshes. See docs/glossary-title-test.md.
const legacy = {
  de: new Set(pairs.de.map(([, slug]) => slug)),
  en: new Set(pairs.en.map(([, slug]) => slug)),
}

export function glossaryTitles(locale: string, slug: string, name: string) {
  const short = name.length <= 32
  const current = locale === 'de'
    ? short
      ? `Was ist ${name}? Definition & Praxis | Synthszr`
      : `${name}: Definition & einfach erklärt | Synthszr`
    : short
      ? `What is ${name}? Definition & Examples | Synthszr`
      : `${name}: Definition & Guide | Synthszr`

  // The test only changes the document title. Preserve the social previews.
  let title = current
  if (locale === 'de' && legacy.de.has(slug)) {
    title = `${name} — einfach erklärt | Synthszr Lexikon`
  } else if (locale === 'en' && legacy.en.has(slug)) {
    title = `${name} — explained | Synthszr Glossary`
  }
  return { title, socialTitle: current }
}
