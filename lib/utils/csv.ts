const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/

/**
 * Neutralizes spreadsheet formula injection (CSV / Excel / Google Sheets) and
 * escapes double quotes per RFC 4180 (#11).
 */
export function escapeCsvCell(value: unknown): string {
  const str = value == null ? '' : String(value)
  const trimmedStart = str.replace(/^[ \u00A0]+/, '')
  const neutralized =
    FORMULA_PREFIX_RE.test(str) || FORMULA_PREFIX_RE.test(trimmedStart)
      ? `'${str}`
      : str
  return `"${neutralized.replace(/"/g, '""')}"`
}
