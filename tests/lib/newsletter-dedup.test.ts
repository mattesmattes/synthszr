import { describe, expect, it } from 'vitest'
import { buildNewsletterDedupKey } from '@/lib/newsletter/fetcher'

describe('buildNewsletterDedupKey (cross-delivery direct + forwarded dedup)', () => {
  it('matches identical newsletters delivered both directly and via auto-forwarding with different display names', () => {
    const direct = buildNewsletterDedupKey(
      'ByteByteGo <bytebytego@substack.com>',
      'How OpenAI Built ChatGPT’s Ad Stack',
    )
    const forwarded = buildNewsletterDedupKey(
      '"ByteByteGo via Mattes" <bytebytego@substack.com>',
      'Fwd:  How  OpenAI Built ChatGPT’s Ad Stack ',
    )
    expect(direct).toBe('bytebytego@substack.com::how openai built chatgpt’s ad stack')
    expect(forwarded).toBe(direct)
  })

  it('strips repeated Fw:/WG:/Re: prefixes cleanly', () => {
    const key = buildNewsletterDedupKey(
      'newcomer@substack.com',
      'WG: Fw: Re: SCOOP: DST Global Is in Talks',
    )
    expect(key).toBe('newcomer@substack.com::scoop: dst global is in talks')
  })

  it('keeps distinct subjects or distinct senders separate and returns null on empty fields', () => {
    expect(
      buildNewsletterDedupKey('bytebytego@substack.com', 'Issue A'),
    ).not.toBe(
      buildNewsletterDedupKey('bytebytego@substack.com', 'Issue B'),
    )
    expect(
      buildNewsletterDedupKey('a@substack.com', 'Same Title'),
    ).not.toBe(
      buildNewsletterDedupKey('b@substack.com', 'Same Title'),
    )
    expect(buildNewsletterDedupKey('', 'Subject')).toBeNull()
    expect(buildNewsletterDedupKey('a@substack.com', '   ')).toBeNull()
  })
})
