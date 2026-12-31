begin;
select plan(11);

select ok((select 'statement_timeout=60s' = any(proconfig)
           from pg_proc where oid = 'public.get_monthly_signups(timestamptz,uuid[])'::regprocedure),
          'PostgREST allows a minute for the monthly signup count');

insert into auth.users (id, email, created_at)
values ('624aa506-40fe-4152-b582-560e9ed93711', 'missing@example.test', '2001-02-01 00:00+00'),
       ('624aa506-40fe-4152-b582-560e9ed93712', 'internal@example.test', '2001-02-15 00:00+00'),
       ('624aa506-40fe-4152-b582-560e9ed93713', 'later@example.test', '2001-03-01 00:00+00');

delete from public.credits where user_id = '624aa506-40fe-4152-b582-560e9ed93711';
delete from public.profiles where id = '624aa506-40fe-4152-b582-560e9ed93711';

set local role service_role;
select is(
  (select signups from public.get_monthly_signups('2001-03-01', '{624aa506-40fe-4152-b582-560e9ed93712}')
   where signup_month = '2001-02-01'),
  1::bigint, 'count unconfirmed accounts without profiles and exclude internal accounts'
);
select results_eq(
  $$select * from public.get_recent_signups('2001-02-01', '2001-03-01', '{624aa506-40fe-4152-b582-560e9ed93712}')$$,
  $$values ('624aa506-40fe-4152-b582-560e9ed93711'::uuid, '2001-02-01 00:00+00'::timestamptz)$$,
  'cohorts use the same exclusions and a half-open date range'
);
reset role;

insert into public.profiles (id, username, created_at)
values ('624aa506-40fe-4152-b582-560e9ed93711', 'missing@example.test', '2001-04-01');

select is(
  (select signups from public.get_monthly_signups() where signup_month = '2001-02-01'),
  2::bigint, 'restoring a profile keeps the original signup month'
);
select is_empty(
  $$select * from public.get_recent_signups('2001-04-01', '2001-05-01')$$,
  'restoring a profile does not create a new signup'
);

insert into public.pruned_user_stats (signup_month, provider, unconfirmed_count, never_signed_in_count, never_used_count)
values ('2001-02-01', 'email', 2, 2, 3);

select is(
  (select sum(signups) from public.get_monthly_signups('2001-03-15')
   where signup_month in ('2001-02-01', '2001-03-01')),
  6::numeric, 'a mid-month report includes earlier pruned months and recent signups'
);
select throws_ok(
  $$select * from public.get_monthly_signups('2001-02-15')$$,
  '22023', 'Cannot split a month with pruned signups', 'reject a partial archived month'
);
select is(
  (select signups from public.get_monthly_signups('2001-03-01') where signup_month = '2001-02-01'),
  5::bigint, 'only the non-overlapping pruning total contributes to completed months'
);

select ok(not has_schema_privilege(role_name, 'maintenance', 'usage')
  and not has_function_privilege(role_name, 'public.get_monthly_signups(timestamptz,uuid[])', 'execute')
  and not has_function_privilege(role_name, 'public.get_recent_signups(timestamptz,timestamptz,uuid[])', 'execute'),
  role_name || ' cannot read signup reports')
from (values ('anon'), ('authenticated')) roles(role_name);

select ok(not has_function_privilege('service_role', 'maintenance.email_hash(text)', 'execute')
  and not has_function_privilege('service_role', 'maintenance.prune_unused_users(text)', 'execute')
  and not has_table_privilege('service_role', 'maintenance.unused_users', 'select'),
  'signup access does not expose private maintenance helpers');

select * from finish();
rollback;
