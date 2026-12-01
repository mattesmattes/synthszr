/**
 * Sender allowlist for untrusted email-triggered ingestion paths
 * (+dailyrepo notes and +synthszr-webcrawler digests).
 *
 * Configure via `ALLOWED_INGESTION_SENDERS` (comma-separated email addresses,
 * case-insensitive). When unset or empty, falls back to `ADMIN_EMAILS`.
 * Fails closed (`false`) if neither variable yields an allowlisted sender.
 */

export function extractEmailAddress(fromHeader: string | null | undefined): string | null {
  if (!fromHeader) return null
  const angleMatch = fromHeader.match(/<([^<>\s]+@[^<>\s]+)>/)
  if (angleMatch) {
    return angleMatch[1].trim().toLowerCase()
  }
  const plainMatch = fromHeader.match(/([^\s<>,"']+@[^\s<>,"']+)/)
  if (plainMatch) {
    return plainMatch[1].trim().toLowerCase()
  }
  return null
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
