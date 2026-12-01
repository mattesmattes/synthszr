/**
 * Shared path matchers for glossary analytics queries.
 * Lives outside Next.js route.ts files because App Router only allows HTTP handler exports there.
 */

export function isGlossaryPath(path: string | null | undefined): boolean {
  return !!path && !path.startsWith('/admin/') && /\/glossary(\/|$)/.test(path)
}

export function glossarySlugFromPath(path: string | null | undefined): string | null {
  if (!path || path.startsWith('/admin/')) return null
  const clean = path.split(/[?#]/)[0]
  const m = clean.match(/\/glossary\/([^/]+)\/?$/)
  return m ? m[1] : null
}
