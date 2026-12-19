-- Add relationship continuity fields to podcast_episode_memory so each
-- episode records how Emma (HOST) and Synthesizer (GUEST)'s dynamic shifted
-- and which relationship threads remain open (bets, promises, unresolved friction).

ALTER TABLE podcast_episode_memory
  ADD COLUMN IF NOT EXISTS relationship_shift TEXT,
  ADD COLUMN IF NOT EXISTS open_threads TEXT[] NOT NULL DEFAULT '{}';
