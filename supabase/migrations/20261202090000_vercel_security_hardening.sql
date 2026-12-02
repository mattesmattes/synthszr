-- Vercel Security Hardening (2026-12-02)
-- Covers:
--   #1  Restrict anon/authenticated column SELECT on public.post_images
--   #24 Restrict anon/authenticated column SELECT on public.generated_posts
--   #19 Partial unique index on public.post_comments excluding soft-deleted rows
--   #25 Dedicated 'comment_verify' purpose on public.subscriber_action_tokens

BEGIN;

-- =============================================================================
-- #1: Column-level SELECT on public.post_images
-- Hides source_text, prompt_text, error_message, daily_repo_id, raw_image_url
-- from anon/authenticated while keeping public image display intact.
-- =============================================================================
REVOKE SELECT ON TABLE public.post_images FROM anon, authenticated;
GRANT SELECT (
  id,
  post_id,
  image_url,
  is_cover,
  generation_status,
  created_at,
  article_index,
  vote_color,
  image_type,
  article_queue_item_id
) ON public.post_images TO anon, authenticated;

-- =============================================================================
-- #24: Column-level SELECT on public.generated_posts
-- Hides pending_glossary_terms, pending_queue_item_ids, content_embedding,
-- digest_id, prompt_id from anon/authenticated.
-- =============================================================================
REVOKE SELECT ON TABLE public.generated_posts FROM anon, authenticated;
GRANT SELECT (
  id,
  title,
  content,
  word_count,
  status,
  created_at,
  updated_at,
  slug,
  excerpt,
  category,
  cover_image_id,
  ai_model,
  published_at
) ON public.generated_posts TO anon, authenticated;

-- =============================================================================
-- #19: Allow soft-delete of agent comments without blocking future legitimate
-- re-submissions on the same section, while keeping daily quota rows counted.
-- =============================================================================
DROP INDEX IF EXISTS public.post_comments_agent_section_uniq;
CREATE UNIQUE INDEX post_comments_agent_section_uniq
  ON public.post_comments USING btree (agent_id, post_id, section_anchor)
  WHERE (agent_id IS NOT NULL AND status <> 'deleted');

-- =============================================================================
-- #25: Separate 'comment_verify' token purpose from 7-day 'comment' (?ct=) links
-- so newsletter ?ct= tokens cannot be exchanged for 90-day reader sessions at
-- /api/comments/verify.
-- =============================================================================
ALTER TABLE public.subscriber_action_tokens
  DROP CONSTRAINT IF EXISTS subscriber_action_tokens_purpose_check;
ALTER TABLE public.subscriber_action_tokens
  ADD CONSTRAINT subscriber_action_tokens_purpose_check
  CHECK (purpose IN ('confirm', 'preferences', 'unsubscribe', 'referral', 'comment', 'comment_verify'));

COMMIT;
