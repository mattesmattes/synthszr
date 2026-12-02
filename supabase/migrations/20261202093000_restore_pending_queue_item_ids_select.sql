-- Restore column-level SELECT for pending_queue_item_ids on public.generated_posts
-- Needed by app/[lang]/page.tsx and app/[lang]/posts/[slug]/page.tsx (anon client),
-- while keeping pending_glossary_terms, digest_id, prompt_id, and content_embedding restricted (#24).

GRANT SELECT (pending_queue_item_ids) ON public.generated_posts TO anon, authenticated;
