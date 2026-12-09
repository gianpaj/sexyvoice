set search_path = '';

-- Production recorded zero scans of this GIN index over 70 days, and no code
-- filters usage_events.metadata with JSONB operators. It used 16 MB and added
-- write cost to every usage event insert.
drop index if exists public.usage_events_metadata_idx;
