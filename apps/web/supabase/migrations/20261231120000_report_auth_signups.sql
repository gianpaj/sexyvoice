set search_path = '';

-- Profiles may be deleted and recreated without a new signup. The view owner
-- reads Auth so the reporting role needs no privileges on auth.users.
-- Keep owner-only helpers private when granting schema lookup to the server.
revoke execute on function maintenance.email_hash(text) from public, anon, authenticated, service_role;
grant usage on schema maintenance to service_role;

create view maintenance.signups as
  select id, created_at from auth.users where created_at is not null;
revoke all on maintenance.signups from public, anon, authenticated;
grant select on maintenance.signups to service_role;

create or replace function public.get_monthly_signups(
  p_before timestamptz default 'infinity',
  p_exclude_user_ids uuid[] default '{}'
)
returns table (signup_month date, signups bigint)
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  cutoff timestamp := p_before at time zone 'UTC';
begin
  if cutoff <> date_trunc('month', cutoff) and exists (
    select from public.pruned_user_stats s
    where s.signup_month = date_trunc('month', cutoff)::date
  ) then
    raise exception 'Cannot split a month with pruned signups' using errcode = '22023';
  end if;

  return query
    select month, sum(n)::bigint from (
      select date_trunc('month', u.created_at at time zone 'UTC')::date as month,
             count(*) as n
      from maintenance.signups u
      where u.created_at < p_before and u.id <> all(p_exclude_user_ids)
      group by 1
      union all
      select s.signup_month, s.never_used_count
      from public.pruned_user_stats s
      where s.signup_month < cutoff
    ) cohorts
    group by month;
end;
$$;

-- Conversion charts need the original signup timestamp and an ID for matching
-- payments. Only recent cohorts still have individual rows after pruning.
create function public.get_recent_signups(
  p_start timestamptz,
  p_end timestamptz,
  p_exclude_user_ids uuid[] default '{}'
)
returns table (id uuid, created_at timestamptz)
language sql stable security invoker
set search_path = ''
as $$
  select u.id, u.created_at
  from maintenance.signups u
  where u.created_at >= p_start and u.created_at < p_end
    and u.id <> all(p_exclude_user_ids);
$$;

revoke execute on function public.get_recent_signups(timestamptz, timestamptz, uuid[])
  from public, anon, authenticated;
grant execute on function public.get_recent_signups(timestamptz, timestamptz, uuid[])
  to service_role;
