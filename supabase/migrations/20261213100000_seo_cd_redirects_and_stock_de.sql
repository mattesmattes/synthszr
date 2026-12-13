-- SEO & GEO Paket C/D:
-- 1. Persistente slug_redirects fuer 404-Heilung im Glossar & bei Rankings-Merges
-- 2. data_de-Spalte auf stock_synthszr_cache fuer deutsche Aktien-Analysen

CREATE TABLE IF NOT EXISTS public.slug_redirects (
  entity_type text NOT NULL CHECK (entity_type IN ('glossary', 'ranking')),
  from_slug text NOT NULL,
  to_slug text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, from_slug),
  CHECK (from_slug <> to_slug)
);

CREATE INDEX IF NOT EXISTS idx_slug_redirects_target
  ON public.slug_redirects (entity_type, to_slug);

ALTER TABLE public.slug_redirects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS slug_redirects_public_read ON public.slug_redirects;
CREATE POLICY slug_redirects_public_read ON public.slug_redirects
  FOR SELECT TO anon, authenticated USING (true);

ALTER TABLE public.stock_synthszr_cache
  ADD COLUMN IF NOT EXISTS data_de jsonb;
