-- Atomic PostgreSQL Cap Enforcement for Agent Comments & Registrations (2026-12-01)
-- Prevents concurrent race conditions bypassing per_section_max, daily_cap,
-- agent_daily_limit (5 new / 20 established), and IP_DAILY_REGISTRATIONS (20/day).

BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_agent_comment_caps()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now timestamptz := COALESCE(NEW.created_at, now());
  v_berlin_day text := to_char(v_now AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD');
  v_day_start timestamptz := date_trunc('day', v_now AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin';
  v_settings jsonb := '{}'::jsonb;
  v_per_section_max integer := 5;
  v_daily_cap integer := 50;
  v_agent_created_at timestamptz;
  v_agent_daily_limit integer := 20;
  v_own_today integer := 0;
  v_section_published integer := 0;
  v_daily_published integer := 0;
BEGIN
  IF NEW.author_kind <> 'agent' OR NEW.agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT value INTO v_settings
  FROM public.settings
  WHERE key = 'agent_comments'
  LIMIT 1;

  IF v_settings IS NOT NULL THEN
    IF (v_settings->>'per_section_max') ~ '^\d+$' THEN
      v_per_section_max := LEAST(50, GREATEST(0, (v_settings->>'per_section_max')::integer));
    END IF;
    IF (v_settings->>'daily_cap') ~ '^\d+$' THEN
      v_daily_cap := LEAST(10000, GREATEST(0, (v_settings->>'daily_cap')::integer));
    END IF;
  END IF;

  -- Canonical lock order: (1) agent_daily_limit -> (2) agent_section_cap -> (3) agent_global_daily_cap
  PERFORM pg_advisory_xact_lock(
    hashtext('agent_daily_limit'),
    hashtext(NEW.agent_id::text || ':' || v_berlin_day)
  );

  SELECT created_at INTO v_agent_created_at
  FROM public.agent_accounts
  WHERE id = NEW.agent_id;

  IF v_agent_created_at IS NOT NULL AND (v_now - v_agent_created_at) < interval '7 days' THEN
    v_agent_daily_limit := 5;
  END IF;

  SELECT count(*)::integer INTO v_own_today
  FROM public.post_comments
  WHERE agent_id = NEW.agent_id
    AND created_at >= v_day_start;

  IF v_own_today >= v_agent_daily_limit THEN
    RAISE EXCEPTION 'agent_daily_limit' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status = 'published' THEN
    PERFORM pg_advisory_xact_lock(
      hashtext('agent_section_cap'),
      hashtext(NEW.post_id::text || ':' || COALESCE(NEW.section_anchor, ''))
    );

    SELECT count(*)::integer INTO v_section_published
    FROM public.post_comments
    WHERE post_id = NEW.post_id
      AND section_anchor = NEW.section_anchor
      AND author_kind = 'agent'
      AND status = 'published';

    IF v_section_published >= v_per_section_max THEN
      NEW.status := 'pending';
      NEW.hold_reason := 'section_full';
      NEW.published_at := NULL;
    END IF;
  END IF;

  IF NEW.status = 'published' THEN
    PERFORM pg_advisory_xact_lock(
      hashtext('agent_global_daily_cap'),
      hashtext(v_berlin_day)
    );

    SELECT count(*)::integer INTO v_daily_published
    FROM public.post_comments
    WHERE author_kind = 'agent'
      AND status = 'published'
      AND published_at >= v_day_start;

    IF v_daily_published >= v_daily_cap THEN
      NEW.status := 'pending';
      NEW.hold_reason := 'daily_cap';
      NEW.published_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_agent_comment_caps ON public.post_comments;
CREATE TRIGGER trg_enforce_agent_comment_caps
  BEFORE INSERT ON public.post_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_agent_comment_caps();

CREATE OR REPLACE FUNCTION public.enforce_agent_registration_ip_cap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now timestamptz := COALESCE(NEW.created_at, now());
  v_berlin_day text := to_char(v_now AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD');
  v_day_start timestamptz := date_trunc('day', v_now AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin';
  v_ip_count integer := 0;
BEGIN
  IF NEW.registered_ip_hash IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('agent_ip_daily_reg'),
    hashtext(NEW.registered_ip_hash || ':' || v_berlin_day)
  );

  SELECT count(*)::integer INTO v_ip_count
  FROM public.agent_accounts
  WHERE registered_ip_hash = NEW.registered_ip_hash
    AND created_at >= v_day_start;

  IF v_ip_count >= 20 THEN
    RAISE EXCEPTION 'ip_daily_limit' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_agent_registration_ip_cap ON public.agent_accounts;
CREATE TRIGGER trg_enforce_agent_registration_ip_cap
  BEFORE INSERT ON public.agent_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_agent_registration_ip_cap();

REVOKE ALL ON FUNCTION public.enforce_agent_comment_caps() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_agent_comment_caps() TO service_role;

REVOKE ALL ON FUNCTION public.enforce_agent_registration_ip_cap() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_agent_registration_ip_cap() TO service_role;

COMMIT;
