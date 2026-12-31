-- Run before the first archived deletion. The preview groups all UTC days
-- after matching IDs, so a month boundary cannot turn a match into a recovery.
select date_trunc('month', day::timestamp)::date as month, internal, source_type, outcome,
  sum(records) as records, sum(duration_seconds) as known_seconds,
  sum(records - duration_count) as missing_duration, sum(characters) as known_characters,
  sum(records - character_count) as missing_length
from maintenance.audio_recovery_preview
group by 1, internal, source_type, outcome
order by 1, internal, source_type, outcome;
