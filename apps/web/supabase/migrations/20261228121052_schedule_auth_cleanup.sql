set search_path = '';

create schema if not exists maintenance;
revoke all on schema maintenance from public, anon, authenticated, service_role;

create table public.pruned_user_stats (
  signup_month date not null,
  provider text not null,
  unconfirmed_count bigint not null,
  never_signed_in_count bigint not null,
  never_used_count bigint not null,
  pruned_at timestamptz not null default now(),
  primary key (signup_month, provider)
);

alter table public.pruned_user_stats enable row level security;
revoke all on public.pruned_user_stats from public, anon, authenticated, service_role;
grant select on public.pruned_user_stats to service_role;

-- Read live and pruned signups in one snapshot, even during a cleanup batch.
create function public.get_monthly_signups(
  p_before timestamptz default 'infinity',
  p_exclude_user_ids uuid[] default '{}'
)
returns table (signup_month date, signups bigint)
language sql stable security invoker
set search_path = ''
as $$
  select month, sum(n)::bigint from (
    select date_trunc('month', p.created_at at time zone 'UTC')::date as month,
           count(*) as n
    from public.profiles p
    where p.created_at < p_before and p.id <> all(p_exclude_user_ids)
    group by 1
    union all
    select s.signup_month, s.never_used_count
    from public.pruned_user_stats s
    where s.signup_month < (p_before at time zone 'UTC')
  ) cohorts
  group by month;
$$;

revoke execute on function public.get_monthly_signups(timestamptz, uuid[])
  from public, anon, authenticated;
grant execute on function public.get_monthly_signups(timestamptz, uuid[]) to service_role;

create function maintenance.clean_auth_state()
returns void
language plpgsql security invoker
set search_path = ''
as $$
begin
  delete from auth.flow_state where id in (
    select id from auth.flow_state
    where created_at < now() - interval '24 hours'
    limit 2000 for update skip locked
  );

  delete from auth.refresh_tokens where id in (
    select t.id from auth.refresh_tokens t
    where (t.revoked or t.created_at < now() - interval '90 days')
      -- Match Supabase Auth's 24-hour grace period for reuse detection.
      -- A lost response can require the active token's parent even later.
      and (t.session_id is null or (
        greatest(t.updated_at, t.created_at) < now() - interval '24 hours'
        and not exists (
          select from auth.refresh_tokens child
          where child.session_id = t.session_id and child.parent = t.token
            and not child.revoked
        )
      ))
    limit 2000 for update skip locked
  );

  -- Both MFA claims and session tokens reference sessions with ON DELETE CASCADE.
  delete from auth.sessions where id in (
    select id from auth.sessions
    where coalesce(refreshed_at at time zone 'UTC', created_at) <= now() - interval '90 days'
    limit 2000 for update skip locked
  );

  delete from cron.job_run_details where runid in (
    select runid from cron.job_run_details
    where start_time < now() - interval '14 days'
    limit 2000 for update skip locked
  );
end;
$$;

-- Require the intact signup grant. Missing profiles can belong to returning
-- users under the separate profile-only retention policy.
create view maintenance.unused_users with (security_invoker = true) as
select u.id,
       date_trunc('month', u.created_at at time zone 'UTC')::date as signup_month,
       coalesce(nullif(u.raw_app_meta_data ->> 'provider', ''), 'unknown') as provider,
       u.confirmed_at is null as unconfirmed,
       u.last_sign_in_at is null as never_signed_in
from auth.users u
join public.profiles p on p.id = u.id
join public.credits c on c.user_id = u.id
where u.created_at < now() - interval '90 days'
  and (u.last_sign_in_at is null or u.last_sign_in_at < now() - interval '90 days')
  and u.deleted_at is null and u.is_super_admin is not true and u.is_sso_user is not true
  and u.banned_until is null
  and p.stripe_id is null
  and c.amount = 10000
  and (
    select count(*) = 1 and bool_and(t.type = 'freemium' and t.amount = 10000
      and t.description = 'Initial user credits'
      and t.subscription_id is null and t.reference_id is null)
    from public.credit_transactions t where t.user_id = u.id
  )
  and not exists (select from public.usage_events where user_id = u.id)
  and not exists (select from public.tts_analysis where user_id = u.id)
  and not exists (select from public.audio_files where user_id = u.id)
  and not exists (select from public.call_sessions where user_id = u.id)
  and not exists (select from public.voices where user_id = u.id)
  and not exists (select from public.prompts where user_id = u.id)
  and not exists (select from public.characters where user_id = u.id)
  and not exists (select from public.api_keys where user_id = u.id)
  and not exists (select from public.cli_login_sessions where user_id = u.id)
  and not exists (select from public.audio_references where user_id = u.id)
  and not exists (select from public.agent_memories where user_id = u.id)
  and not exists (select from public.call_session_analysis where user_id = u.id)
  and not exists (select from public.conversations where user_id = u.id)
  and not exists (select from public.account_conversation_erasures where user_id = u.id)
  and not exists (select from public.feedback where user_id = u.id)
  and not exists (select from public.speech_generation_jobs where user_id = u.id)
  and not exists (select from public.voice_chat_runs where user_id = u.id)
  and not exists (select from public.voice_conversation_leases where user_id = u.id)
  and not exists (select from auth.sessions where user_id = u.id)
  and not exists (select from auth.refresh_tokens where user_id = u.id::text)
  and not exists (select from auth.flow_state where user_id = u.id)
  and not exists (select from auth.flow_state where linking_target_id = u.id)
  and not exists (select from auth.mfa_factors where user_id = u.id)
  and not exists (select from auth.webauthn_credentials where user_id = u.id)
  and not exists (select from auth.oauth_consents where user_id = u.id)
  and not exists (select from auth.oauth_authorizations where user_id = u.id)
  and not exists (select from storage.objects where owner = u.id or owner_id = u.id::text)
  and not exists (select from storage.buckets where owner = u.id or owner_id = u.id::text)
  and not exists (select from storage.s3_multipart_uploads where owner_id = u.id::text)
  and not exists (select from storage.s3_multipart_uploads_parts where owner_id = u.id::text);

create function maintenance.prune_unused_users(mode text default '--dry-run')
returns bigint
language plpgsql security invoker
set search_path = ''
as $$
declare
  candidates uuid[];
  eligible uuid[];
  removed bigint;
begin
  if mode = '--dry-run' then
    return (select count(*) from maintenance.unused_users);
  elsif mode is distinct from '--apply' then
    raise exception 'Expected --dry-run or --apply';
  end if;

  -- Lock both FK parents and the mutable balance. Recheck with a fresh
  -- snapshot in case activity committed while we were selecting the batch.
  select array_agg(id) into candidates from (
    select id from maintenance.unused_users
    order by id limit 250 for update skip locked
  ) batch;

  with batch as materialized (
    select * from maintenance.unused_users where id = any(candidates)
  ), recorded as (
    insert into public.pruned_user_stats as stats
      (signup_month, provider, unconfirmed_count, never_signed_in_count, never_used_count)
    select signup_month, provider, count(*) filter (where unconfirmed),
           count(*) filter (where never_signed_in), count(*)
    from batch
    group by signup_month, provider
    order by signup_month, provider
    on conflict (signup_month, provider) do update set
      unconfirmed_count = stats.unconfirmed_count + excluded.unconfirmed_count,
      never_signed_in_count = stats.never_signed_in_count + excluded.never_signed_in_count,
      never_used_count = stats.never_used_count + excluded.never_used_count,
      pruned_at = now()
  )
  select array_agg(id) into eligible from batch;

  if eligible is null then
    return 0;
  end if;

  delete from public.credits where user_id = any(eligible);
  delete from public.profiles where id = any(eligible);
  delete from auth.users where id = any(eligible);
  get diagnostics removed = row_count;
  if removed <> cardinality(eligible) then
    raise exception 'Incomplete user deletion';
  end if;
  return removed;
end;
$$;

revoke execute on function maintenance.clean_auth_state(), maintenance.prune_unused_users(text)
  from public, anon, authenticated, service_role;

-- Separate transactions every five minutes on Sunday. The minute-by-minute
-- voice chat job alone contributes 10,080 log rows per week.
select cron.schedule('clean-auth-state', '*/5 4 * * 0',
  $cron$select maintenance.clean_auth_state()$cron$);
select cron.schedule('prune-unused-users', '*/5 5 * * 0',
  $cron$select maintenance.prune_unused_users('--apply')$cron$);
