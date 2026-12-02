/**
 * Sender allowlist for untrusted email-triggered ingestion paths
 * (+dailyrepo notes and +synthszr-webcrawler digests).
 *
 * Configure via `ALLOWED_INGESTION_SENDERS` (comma-separated email addresses,
 * case-insensitive). When unset or empty, falls back to `ADMIN_EMAILS`.
 * Fails closed (`false`) if neither variable yields an allowlisted sender.
 */

const STRICT_SENDER_EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

/**
 * Strict email validation that rejects whitespace, quotes, operators, angle brackets,
 * parentheses, commas, and control characters so sender addresses are safe in
 * allowlists and Gmail `from:` queries without operator injection.
 */
export function isValidSenderEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false
  const trimmed = email.trim()
  if (trimmed.length === 0 || trimmed.length > 254) return false
  if (/[\x00-\x1F\x7F\s<>"'(),;:\\]/.test(trimmed)) return false
  return STRICT_SENDER_EMAIL_RE.test(trimmed)
}

/**
 * Blanks out properly closed double-quoted RFC 5322 display names so an attacker
 * cannot spoof the address inside `"Trusted <trusted@domain>" <evil@attacker.com>`
 * when extracting `<addr>` from the header. Returns `null` on unclosed quotes or
 * control characters.
 */
function stripQuotedDisplayNames(raw: string): string | null {
  if (/[\x00-\x1F\x7F]/.test(raw)) return null
  let out = ''
  let inQuotes = false
  let escaped = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (escaped) {
      escaped = false
      if (!inQuotes) out += ch
      continue
    }
    if (ch === '\\' && inQuotes) {
      escaped = true
      continue
    }
    if (ch === '"') {
      inQuotes = !inQuotes
      out += ' '
      continue
    }
    if (!inQuotes) {
      out += ch
    }
  }
  return inQuotes ? null : out
}

export function extractEmailAddress(fromHeader: string | null | undefined): string | null {
  if (!fromHeader || typeof fromHeader !== 'string') return null
  const unquoted = stripQuotedDisplayNames(fromHeader.trim())
  if (unquoted === null) return null

  // Reject multi-recipient From headers outside quotes (e.g. "a@x.com, b@y.com")
  if (unquoted.includes(',')) return null

  if (unquoted.includes('<') || unquoted.includes('>')) {
    const angleMatch = unquoted.match(/^[^<>]*<([^<>\s]+)>\s*$/)
    if (!angleMatch) return null
    const candidate = angleMatch[1].trim().toLowerCase()
    return isValidSenderEmail(candidate) ? candidate : null
  }

  const candidate = unquoted.trim().toLowerCase()
  return isValidSenderEmail(candidate) ? candidate : null
}

function parseEmailSet(raw: string | undefined): Set<string> | null {
  if (!raw) return null
  const entries = raw
    .split(',')
    .map((s) => extractEmailAddress(s) ?? s.trim().toLowerCase())
    .filter(Boolean)
  return entries.length > 0 ? new Set(entries) : null
}

export function getAllowedIngestionSenders(
  rawEnv: string | undefined = process.env.ALLOWED_INGESTION_SENDERS,
  fallbackAdminEnv: string | undefined = process.env.ADMIN_EMAILS,
): Set<string> | null {
  return parseEmailSet(rawEnv) ?? parseEmailSet(fallbackAdminEnv)
}

export function isAllowedIngestionSender(
  fromHeader: string | null | undefined,
  rawEnv: string | undefined = process.env.ALLOWED_INGESTION_SENDERS,
  fallbackAdminEnv: string | undefined = process.env.ADMIN_EMAILS,
): boolean {
  const allowlist = getAllowedIngestionSenders(rawEnv, fallbackAdminEnv)
  if (!allowlist) return false
  const sender = extractEmailAddress(fromHeader)
  if (!sender) return false
  return allowlist.has(sender)
}
