-- Complete Supabase RLS, View, Function, and Least-Privilege Hardening Migration (2026-12-01)
-- Remediates all 3 RLS findings from Security Audit run-2, revokes unnecessary anon/authenticated
-- table & RPC grants across the public schema, and pins function search_path settings.

BEGIN;

-- =============================================================================
-- 1. Views: enforce security_invoker = true and revoke PUBLIC/anon/authenticated
-- =============================================================================
ALTER VIEW IF EXISTS public.news_queue_source_distribution SET (security_invoker = true);
REVOKE ALL ON public.news_queue_source_distribution FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.news_queue_source_distribution TO service_role;

ALTER VIEW IF EXISTS public.todays_unprocessed SET (security_invoker = true);
REVOKE ALL ON public.todays_unprocessed FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.todays_unprocessed TO service_role;

ALTER VIEW IF EXISTS public.active_sources SET (security_invoker = true);
REVOKE ALL ON public.active_sources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.active_sources TO service_role;

ALTER VIEW IF EXISTS public.news_queue_selectable SET (security_invoker = true);
REVOKE ALL ON public.news_queue_selectable FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.news_queue_selectable TO service_role;

DO $$
DECLARE
  v_rec RECORD;
BEGIN
  FOR v_rec IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v'
  LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v_rec.relname);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', v_rec.relname);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', v_rec.relname);
  END LOOP;
END $$;

-- =============================================================================
-- 2. post_comments: revoke anon policy & grants (all app callers use createAdminClient)
-- =============================================================================
ALTER TABLE IF EXISTS public.post_comments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS post_comments_public_read ON public.post_comments;
REVOKE ALL ON TABLE public.post_comments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.post_comments TO service_role;

-- =============================================================================
-- 3. Drop legacy permissive TO public policies & stale anon/public policies
-- =============================================================================
DROP POLICY IF EXISTS "Service role full access" ON public.gmail_tokens;
DROP POLICY IF EXISTS "Service role full access" ON public.settings;
DROP POLICY IF EXISTS ns_public_read ON public.newsletter_sources;

DROP POLICY IF EXISTS "rankings public read products" ON public.products;
DROP POLICY IF EXISTS "rankings public read categories" ON public.product_categories;
DROP POLICY IF EXISTS "rankings public read membership" ON public.product_category_membership;
DROP POLICY IF EXISTS "rankings public read mentions" ON public.product_mentions;
DROP POLICY IF EXISTS "rankings public read mention_categories" ON public.product_mention_categories;
DROP POLICY IF EXISTS "rankings public read features" ON public.product_features_current;
DROP POLICY IF EXISTS "rankings public read rankings" ON public.product_rankings;
DROP POLICY IF EXISTS "rankings public read assets" ON public.product_assets;

-- Explicitly track RLS & REVOKE for all 9 internal/admin tables from run-2
ALTER TABLE IF EXISTS public.gmail_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.gmail_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.gmail_tokens TO service_role;

ALTER TABLE IF EXISTS public.settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.settings TO service_role;

ALTER TABLE IF EXISTS public.excluded_senders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.excluded_senders FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.excluded_senders TO service_role;

ALTER TABLE IF EXISTS public.post_company_mentions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.post_company_mentions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.post_company_mentions TO service_role;

ALTER TABLE IF EXISTS public.podcast_personality_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.podcast_personality_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.podcast_personality_state TO service_role;

ALTER TABLE IF EXISTS public.ad_promos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ad_promos FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ad_promos TO service_role;

ALTER TABLE IF EXISTS public.news_queue_filter_tags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.news_queue_filter_tags FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.news_queue_filter_tags TO service_role;

ALTER TABLE IF EXISTS public.tip_promos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tip_promos FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.tip_promos TO service_role;

ALTER TABLE IF EXISTS public.podcast_episode_memory ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.podcast_episode_memory FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.podcast_episode_memory TO service_role;

-- =============================================================================
-- 4. Tighten ui_translations policy to TO anon & enforce schema-wide least privilege
-- =============================================================================
DROP POLICY IF EXISTS "Anyone can read ui_translations" ON public.ui_translations;
DROP POLICY IF EXISTS ui_translations_public_read ON public.ui_translations;
CREATE POLICY ui_translations_public_read ON public.ui_translations
  FOR SELECT TO anon
  USING (true);

-- Only these 7 tables are legitimately queried with anon/server public clients in app/ & lib/.
-- All other public tables are service_role-only (RLS enabled, no anon/authenticated grants).
DO $$
DECLARE
  v_rec RECORD;
  v_public_read_tables CONSTANT text[] := ARRAY[
    'posts',
    'generated_posts',
    'content_translations',
    'post_images',
    'static_pages',
    'languages',
    'ui_translations'
  ];
BEGIN
  FOR v_rec IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_rec.relname);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_rec.relname);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_rec.relname);

    IF v_rec.relname = ANY (v_public_read_tables) THEN
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO anon', v_rec.relname);
    END IF;
  END LOOP;
END $$;

-- =============================================================================
-- 5. Functions / RPCs: revoke PUBLIC/anon/authenticated EXECUTE & pin search_path
-- =============================================================================
-- All .rpc() callers in app/ and lib/ use createAdminClient() / SUPABASE_SERVICE_ROLE_KEY.
DO $$
DECLARE
  f_rec RECORD;
BEGIN
  FOR f_rec IN
    SELECT p.oid::regprocedure::text AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f_rec.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f_rec.sig);
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.analytics_daily_counts(timestamp with time zone, timestamp with time zone, text, text, boolean)') IS NOT NULL THEN
    ALTER FUNCTION public.analytics_daily_counts(timestamp with time zone, timestamp with time zone, text, text, boolean)
      SET search_path = pg_catalog, public;
  END IF;

  IF to_regprocedure('public.podcast_plays_daily_counts(timestamp with time zone, timestamp with time zone)') IS NOT NULL THEN
    ALTER FUNCTION public.podcast_plays_daily_counts(timestamp with time zone, timestamp with time zone)
      SET search_path = pg_catalog, public;
  END IF;
END $$;

COMMIT;
