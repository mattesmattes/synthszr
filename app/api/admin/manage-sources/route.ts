/**
 * Manage Newsletter Sources API
 * POST: Add sources and/or exclude senders, then fetch new sources
 */

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdminRequest } from '@/lib/auth/session'
import { GmailClient } from '@/lib/gmail/client'
import { parseNewsletterHtml } from '@/lib/email/parser'
import { isValidSenderEmail } from '@/lib/security/ingestion-allowlist'

export const runtime = 'nodejs'

interface ManageSourcesRequest {
  addSources: Array<{ email: string; name: string }>
  excludeSenders: Array<{ email: string; name: string }>
}

export async function POST(request: NextRequest) {
  // Check admin session
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body: ManageSourcesRequest = await request.json()
    const { addSources = [], excludeSenders = [] } = body

    const supabase = createAdminClient()
    const results = {
      sourcesAdded: 0,
      sendersExcluded: 0,
      newslettersFetched: 0,
      errors: [] as string[]
    }

    const validAddedEmails: string[] = []

    // 1. Add new sources to newsletter_sources
    // Note: We set created_at explicitly so re-enabled sources appear at the top of the list
    if (addSources.length > 0) {
      for (const source of addSources) {
        const emailLower = typeof source?.email === 'string' ? source.email.trim().toLowerCase() : ''
        if (!isValidSenderEmail(emailLower)) {
          results.errors.push(`Invalid sender email: ${String(source?.email ?? '').slice(0, 80)}`)
          continue
        }

        // First, remove from excluded_senders if present (user changed their mind)
        const { error: deleteExcludeError } = await supabase
          .from('excluded_senders')
          .delete()
          .eq('email', emailLower)

        if (deleteExcludeError) {
          console.warn(`[ManageSources] Could not remove ${emailLower} from excluded_senders:`, deleteExcludeError)
        }

        // Check if source already exists
        const { data: existing } = await supabase
          .from('newsletter_sources')
          .select('id, enabled')
          .eq('email', emailLower)
          .single()

        if (existing) {
          // Update existing source - set enabled=true and update created_at so it appears as "new"
          const { error } = await supabase
            .from('newsletter_sources')
            .update({
              name: source.name || null,
              enabled: true,
              created_at: new Date().toISOString() // Update timestamp so it appears at top
            })
            .eq('id', existing.id)

          if (error) {
            console.error(`[ManageSources] Failed to update source ${emailLower}:`, error)
            results.errors.push(`Failed to update source ${source.email}: ${error.message}`)
          } else {
            console.log(`[ManageSources] Updated existing source: ${emailLower} (was enabled: ${existing.enabled})`)
            results.sourcesAdded++
            validAddedEmails.push(emailLower)
          }
        } else {
          // Insert new source
          const { error } = await supabase
            .from('newsletter_sources')
            .insert({
              email: emailLower,
              name: source.name || null,
              enabled: true
            })

          if (error) {
            console.error(`[ManageSources] Failed to insert source ${emailLower}:`, error)
            results.errors.push(`Failed to add source ${source.email}: ${error.message}`)
          } else {
            console.log(`[ManageSources] Added new source: ${emailLower}`)
            results.sourcesAdded++
            validAddedEmails.push(emailLower)
          }
        }
      }
    }

    // 2. Add to excluded_senders
    if (excludeSenders.length > 0) {
      for (const sender of excludeSenders) {
        const senderEmail = typeof sender?.email === 'string' ? sender.email.trim().toLowerCase() : ''
        if (!isValidSenderEmail(senderEmail)) {
          results.errors.push(`Invalid sender email to exclude: ${String(sender?.email ?? '').slice(0, 80)}`)
          continue
        }
        const { error } = await supabase
          .from('excluded_senders')
          .upsert({
            email: senderEmail,
            name: sender.name || null,
            reason: 'user_excluded'
          }, { onConflict: 'email' })

        if (error) {
          results.errors.push(`Failed to exclude ${sender.email}: ${error.message}`)
        } else {
          results.sendersExcluded++
        }
      }
    }

    // 3. If sources were added, fetch their newsletters immediately
    if (validAddedEmails.length > 0) {
      try {
        // Get Gmail token
        const { data: tokenData } = await supabase
          .from('gmail_tokens')
          .select('refresh_token')
          .limit(1)
          .single()

        if (tokenData?.refresh_token) {
          const gmailClient = new GmailClient(tokenData.refresh_token)
          const newSourceEmails = validAddedEmails

          // Fetch last 7 days of emails from new sources
          const afterDate = new Date()
          afterDate.setDate(afterDate.getDate() - 7)

          const emails = await gmailClient.fetchEmailsFromSenders(newSourceEmails, 30, afterDate)
          console.log(`[ManageSources] Fetched ${emails.length} emails from ${newSourceEmails.length} new sources`)

          // Process and store each email
          for (const email of emails) {
            try {
              // BULLETPROOF: Check by gmail_message_id
              const { data: existing } = await supabase
                .from('daily_repo')
                .select('id')
                .eq('gmail_message_id', email.id)
                .single()

              if (existing) continue

              const newsletterDate = email.date.toISOString().split('T')[0]
              const htmlContent = email.htmlBody || email.textBody || ''
              const parsed = parseNewsletterHtml(htmlContent, email.subject, email.from, email.date)

              // Store newsletter with gmail_message_id for bulletproof deduplication
              const { error: insertError } = await supabase
                .from('daily_repo')
                .insert({
                  source_type: 'newsletter',
                  source_email: email.from,
                  title: email.subject,
                  content: parsed.plainText,
                  raw_html: htmlContent,
                  newsletter_date: newsletterDate,
                  email_received_at: email.date.toISOString(),
                  gmail_message_id: email.id,
                })

              if (!insertError) {
                results.newslettersFetched++
              }
            } catch (err) {
              console.error(`[ManageSources] Error processing email:`, err)
            }
          }
        }
      } catch (err) {
        console.error('[ManageSources] Error fetching from new sources:', err)
        results.errors.push('Failed to fetch from new sources: ' + (err instanceof Error ? err.message : 'Unknown error'))
      }
    }

    return NextResponse.json(results)
  } catch (error) {
    console.error('[ManageSources] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
