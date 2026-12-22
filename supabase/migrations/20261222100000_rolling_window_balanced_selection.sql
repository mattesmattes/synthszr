-- Rollierendes 24h-Fenster in get_balanced_queue_selection statt hartem Mitternachts-Cut (Europe/Berlin).
--
-- Befund 2026-12-22 (draft 221226):
-- 1. Der Mitternachts-Cut (00:00 Europe/Berlin) schob alle US-Abend-Launches (19:00-23:59 MEZ)
--    und Techmeme-RSS-Artikel mit gesetztem email_received_at pauschal ins Backlog.
-- 2. Artikel ohne email_received_at (z. B. Newsletter und Crawl-Treffer nach 00:00 MEZ)
--    fielen auf queued_at zurueck und zogen dadurch an deutlich hoeher bewerteten
--    Top-Stories desselben Techmeme-Laufs vorbei (z. B. VentureBeat Opus 5.6: 11.60 vs. 7.75).
--
-- Fix:
-- - fresh_cutoff := NOW() - INTERVAL '24 hours'
-- - Backlog-Grenze einheitlich auf q.queued_at < fresh_cutoff
-- - Recency-Daempfung innerhalb jeder Gruppe beibehalten, mit GREATEST(..., 0.0) gegen
--   etwaige leicht in der Zukunft liegende Timestamps
-- - search_path gepinnt auf pg_catalog, public (Security Audit Part 2, 2026-11-25)

CREATE OR REPLACE FUNCTION public.get_balanced_queue_selection(
  max_items INTEGER DEFAULT 10,
  target_source_limit NUMERIC DEFAULT 0.30
)
RETURNS TABLE (
  id UUID,
  title TEXT,
  source_identifier TEXT,
  source_display_name TEXT,
  total_score NUMERIC,
  selection_rank INTEGER
)
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  selected_count INTEGER := 0;
  source_counts JSONB := '{}'::jsonb;
  item RECORD;
  max_per_source INTEGER;
  fresh_cutoff TIMESTAMPTZ;
BEGIN
  -- Calculate absolute maximum items per source (at least 1)
  max_per_source := GREATEST(1, FLOOR(max_items * target_source_limit)::INTEGER);

  -- Rolling 24h window so US evening launches and RSS items with email_received_at
  -- compete fairly with overnight newsletter/techmeme arrivals.
  fresh_cutoff := NOW() - INTERVAL '24 hours';

  FOR item IN
    SELECT
      q.id,
      q.title,
      q.source_identifier,
      q.source_display_name,
      q.total_score,
      (q.queued_at < fresh_cutoff) AS is_backlog,
      -- Recency-boosted score for ordering within each group only
      q.total_score * (
        1.0 - LEAST(
          GREATEST(EXTRACT(EPOCH FROM (NOW() - COALESCE(q.email_received_at, q.queued_at))), 0.0) / 172800.0,
          1.0
        ) * 0.2
      ) AS boosted_score
    FROM public.news_queue q
    LEFT JOIN public.daily_repo dr ON q.daily_repo_id = dr.id
    WHERE q.status = 'pending'
      AND q.expires_at > NOW()
      AND (dr.source_type IS NULL OR dr.source_type != 'webcrawl')
    ORDER BY
      (q.queued_at < fresh_cutoff) ASC,
      q.total_score * (
        1.0 - LEAST(
          GREATEST(EXTRACT(EPOCH FROM (NOW() - COALESCE(q.email_received_at, q.queued_at))), 0.0) / 172800.0,
          1.0
        ) * 0.2
      ) DESC
  LOOP
    DECLARE
      current_source_count INTEGER;
      should_skip BOOLEAN := false;
    BEGIN
      current_source_count := COALESCE((source_counts->>item.source_identifier)::INTEGER, 0);

      IF current_source_count >= max_per_source THEN
        should_skip := true;
      END IF;

      IF should_skip THEN
        CONTINUE;
      END IF;

      selected_count := selected_count + 1;
      source_counts := jsonb_set(
        source_counts,
        ARRAY[item.source_identifier],
        to_jsonb(current_source_count + 1)
      );

      id := item.id;
      title := item.title;
      source_identifier := item.source_identifier;
      source_display_name := item.source_display_name;
      total_score := item.total_score;
      selection_rank := selected_count;

      RETURN NEXT;

      EXIT WHEN selected_count >= max_items;
    END;
  END LOOP;
END;
$$;
