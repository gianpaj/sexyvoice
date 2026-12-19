-- Correct dashboard Grok TTS provider costs from $4.20/M to $15/M characters.
-- Deploy the pricing fix before running this backfill.
-- Run the preview first, then the complete transaction as the table owner.
-- Only dollar_amount changes. Corrected rows do not match on a second run.

-- Read-only preview: matching rows and the change in recorded provider cost.
select
  count(*) as rows_to_update,
  coalesce(sum(ue.input_chars), 0) as input_chars,
  min(ue.occurred_at) as first_affected_at,
  max(ue.occurred_at) as last_affected_at,
  coalesce(sum(ue.dollar_amount), 0) as current_cost_usd,
  coalesce(sum(round(ue.input_chars::numeric * 0.000015, 6)), 0)
    as corrected_cost_usd,
  coalesce(sum(
    round(ue.input_chars::numeric * 0.000015, 6) - ue.dollar_amount
  ), 0) as increase_usd
from public.usage_events as ue
where ue.source_type = 'tts'
  and ue.model = 'xai'
  and ue.unit = 'chars'
  and ue.input_chars > 0
  and ue.dollar_amount = round(ue.input_chars::numeric * 0.0000042, 6);

-- Apply only after approval. The lock blocks concurrent writes until commit.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

lock table public.usage_events in share row exclusive mode;

-- Require the expected append-only guard so its enabled state is preserved.
do $backfill$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger
    where tgrelid = 'public.usage_events'::regclass
      and tgname = 'usage_events_prevent_update'
      and tgenabled = 'O'
      and not tgisinternal
  ) then
    raise exception 'Expected usage_events_prevent_update to be enabled';
  end if;
end;
$backfill$;

-- Disable only the update guard; RLS and other triggers remain configured.
alter table public.usage_events
  disable trigger usage_events_prevent_update;

with corrected as (
  update public.usage_events as ue
  set dollar_amount = round(ue.input_chars::numeric * 0.000015, 6)
  where ue.source_type = 'tts'
    and ue.model = 'xai'
    and ue.unit = 'chars'
    and ue.input_chars > 0
    and ue.dollar_amount = round(ue.input_chars::numeric * 0.0000042, 6)
  returning ue.input_chars, ue.dollar_amount
)
select
  count(*) as rows_updated,
  coalesce(sum(round(input_chars::numeric * 0.0000042, 6)), 0)
    as previous_cost_usd,
  coalesce(sum(dollar_amount), 0) as corrected_cost_usd,
  coalesce(sum(
    dollar_amount - round(input_chars::numeric * 0.0000042, 6)
  ), 0) as increase_usd
from corrected;

alter table public.usage_events
  enable trigger usage_events_prevent_update;

commit;
