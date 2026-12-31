begin;
select plan(31);

-- Some tables link users through a conversation instead of a direct FK.
select is_empty($$
  with ownership_columns as (
    select fk.conrelid as relation, unnest(fk.conkey) as col
    from pg_constraint fk
    where fk.contype = 'f'
      and fk.connamespace = 'public'::regnamespace
      and fk.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
    union
    select c.oid, a.attnum
    from pg_class c join pg_attribute a on a.attrelid = c.oid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and a.attname = 'user_id'
  )
  select relation::regclass, col from ownership_columns
  except
  select d.refobjid::regclass, d.refobjsubid
  from pg_rewrite r
  join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = r.oid
  where r.ev_class = 'maintenance.unused_users'::regclass
    and d.refclassid = 'pg_class'::regclass
$$, 'the pruning view checks public user_id columns and FKs to users and profiles');

create temp table fixtures as
select n, gen_random_uuid() as id from generate_series(1, 12) n;

insert into auth.users (id, email, created_at, email_confirmed_at, last_sign_in_at, raw_app_meta_data)
select id, id || '@example.test',
       case when n = 3 then now() - interval '90 days' else '2020-01-31 23:59+00' end,
       case when n = 2 then '2020-02-01'::timestamptz end,
       case when n = 2 then '2020-02-01'::timestamptz when n = 4 then now() - interval '90 days' end,
       '{"provider":"email"}'
from fixtures;

update public.profiles p set created_at = u.created_at
from auth.users u join fixtures f on f.id = u.id where p.id = u.id;

create temp table before_pruning as select * from public.get_monthly_signups();

update public.profiles set stripe_id = 'cus_test' where id = (select id from fixtures where n = 5);
insert into public.credit_transactions (user_id, type, amount, description, reference_id)
select id, 'purchase', 100, 'test', 'payment-test' from fixtures where n = 6;
update public.credits set amount = 9999 where user_id = (select id from fixtures where n = 7);
insert into public.usage_events (user_id, source_type, unit, quantity, credits_used)
select id, 'tts', 'chars', 5, 0 from fixtures where n = 8;
insert into public.api_keys (user_id, key_hash, key_prefix, name)
select id, 'cleanup-test', 'prefix', 'test' from fixtures where n = 9;
insert into public.audio_files (user_id, voice_id, storage_key, duration, text_content, url, model)
select id, (select id from public.voices limit 1), 'test', 1, 'test', 'test', 'test'
from fixtures where n = 10;
insert into public.call_sessions (user_id, voice_id, model)
select id, (select id from public.voices limit 1), 'test' from fixtures where n = 11;

insert into auth.sessions (id, user_id, created_at, refreshed_at)
select id, id, now() - interval '100 days', case when n = 12 then now() - interval '89 days' end
from fixtures where n in (1, 12);
insert into auth.mfa_amr_claims (id, session_id, authentication_method, created_at, updated_at)
select id, id, 'password', now(), now() from fixtures where n in (1, 12);
insert into auth.refresh_tokens (token, revoked, created_at)
values ('cleanup-old', false, now() - interval '91 days'),
       ('cleanup-revoked', true, now()), ('cleanup-live', false, now());
insert into auth.refresh_tokens (session_id, token, parent, revoked, created_at, updated_at)
select id, token, parent, revoked, now() - age, now() - since_rotation
from fixtures cross join (values
  ('obsolete', null, true, interval '95 days', interval '2 days'),
  ('retry', 'obsolete', true, interval '2 days', interval '23 hours'),
  ('previous', 'retry', true, interval '4 days', interval '3 days'),
  ('current', 'previous', false, interval '3 days', interval '3 days')
) tokens(token, parent, revoked, age, since_rotation)
where n = 12;
insert into auth.flow_state (id, provider_type, authentication_method, created_at)
select id, 'email', 'password', now() - n * interval '1 hour' from fixtures where n in (3, 4);
update auth.flow_state set created_at = now() - interval '25 hours' where id = (select id from fixtures where n = 3);
insert into cron.job_run_details (jobid, runid, start_time)
values (-1, -1, now() - interval '15 days'), (-1, -2, now());

select maintenance.clean_auth_state();
select is((select array_agg(n) from auth.sessions join fixtures using (id)), '{12}'::int[], 'keep refreshed sessions');
select is((select array_agg(n) from auth.mfa_amr_claims join fixtures using (id)), '{12}'::int[], 'cascade only stale claims');
select is((select count(*) from auth.refresh_tokens where token like 'cleanup-%'), 1::bigint, 'remove revoked and expired tokens');
select ok(exists(select from auth.refresh_tokens where token = 'cleanup-live'), 'keep live tokens');
select is(
  (select array_agg(token::text order by token) from auth.refresh_tokens
   where session_id = (select id from fixtures where n = 12)),
  array['current', 'previous', 'retry'], 'keep the active token, its parent and recent rotations'
);
select is((select array_agg(n) from auth.flow_state join fixtures using (id)), '{4}'::int[], 'expire day-old flows');
select is((select array_agg(runid) from cron.job_run_details where jobid = -1), '{-2}'::bigint[], 'keep recent logs');

select throws_ok($$select maintenance.prune_unused_users('--aply')$$,
  'P0001', 'Expected --dry-run or --apply', 'reject a misspelled mode');
select throws_ok($$select maintenance.prune_unused_users(null)$$,
  'P0001', 'Expected --dry-run or --apply', 'reject a null mode');
select results_eq(
  $$select jobname, schedule, command from cron.job
    where active and jobname in ('clean-auth-state', 'prune-unused-users') order by jobname$$,
  $$values ('clean-auth-state', '*/5 4 * * 0', 'select maintenance.clean_auth_state()'),
           ('prune-unused-users', '*/5 5 * * 0', 'select maintenance.prune_unused_users(''--apply'')')$$,
  'Sunday cleanup runs before pruning in apply mode'
);

select is(maintenance.prune_unused_users(), 2::bigint, 'preview by default');
select is(maintenance.prune_unused_users('--dry-run'), 2::bigint, 'preview keeps users');
select is_empty('select * from public.pruned_user_stats', 'preview writes no stats');
select ok(not has_schema_privilege('authenticated', 'maintenance', 'usage'), 'clients cannot run cleanup');
select ok(not has_table_privilege('anon', 'public.pruned_user_stats', 'select'), 'stats are private');

create function pg_temp.block_delete() returns trigger language plpgsql as $$
begin
  raise exception 'blocked deletion';
end;
$$;
create trigger block_delete before delete on auth.users
for each row execute function pg_temp.block_delete();
select throws_ok($$select maintenance.prune_unused_users('--apply')$$, 'P0001', 'blocked deletion',
                 'a failed Auth delete aborts the batch');
drop trigger block_delete on auth.users;
select is_empty('select * from public.pruned_user_stats', 'failed batch rolls back counts');

select is(maintenance.prune_unused_users('--apply'), 2::bigint, 'delete only empty accounts');
select is((select array_agg(n order by n) from auth.users join fixtures using (id)),
          '{3,4,5,6,7,8,9,10,11,12}'::int[], 'keep recent, paying and active users');
select results_eq(
  'select signup_month, provider, unconfirmed_count, never_signed_in_count, never_used_count from public.pruned_user_stats',
  $$values ('2020-01-01'::date, 'email'::text, 1::bigint, 1::bigint, 2::bigint)$$,
  'count overlapping activation states by UTC signup month and provider'
);

select set_eq('select * from public.get_monthly_signups()', 'select * from before_pruning',
              'monthly signup counts survive pruning');
select is(
  (select sum(signups) from public.get_monthly_signups('2020-02-01', array[(select id from fixtures where n = 4)])),
  10::numeric, 'daily totals include pruned signups and exclude internal and later profiles'
);

insert into auth.users (id, email, created_at, raw_app_meta_data)
select gen_random_uuid(), gen_random_uuid() || '@example.test', '2020-01-01', '{"provider":"email"}'
from generate_series(1, 251);

select is(maintenance.prune_unused_users('--apply'), 250::bigint, 'bound each batch');
select is(maintenance.prune_unused_users('--apply'), 1::bigint, 'resume with remaining user');
select is((select never_used_count from public.pruned_user_stats), 253::bigint, 'add batches once');

set local role service_role;
select lives_ok('select * from public.get_monthly_signups()', 'reports can read the rollup');
reset role;

insert into fixtures select n, gen_random_uuid() from generate_series(13, 23) n;
insert into auth.users (id, email, created_at, is_super_admin, is_sso_user, deleted_at, banned_until)
select id, id || '@example.test', now() - interval '100 days', n = 13, n = 14,
       case when n = 15 then now() end, case when n = 16 then now() + interval '1 day' end
from fixtures where n >= 13;
update public.credit_transactions set description = 'Restored initial user credits'
where user_id = (select id from fixtures where n = 17);
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
select id, id, 'totp', 'verified', now(), now() from fixtures where n = 18;
insert into auth.webauthn_credentials (user_id, credential_id, public_key)
select id, 'test', 'test' from fixtures where n = 19;
insert into storage.buckets (id, name, owner_id)
select id::text, id::text, id::text from fixtures where n = 20;
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, token_endpoint_auth_method)
select id, 'manual', 'https://example.test', 'authorization_code', 'none' from fixtures where n = 21;
insert into auth.oauth_consents (id, user_id, client_id, scopes)
select id, id, id, 'openid' from fixtures where n = 21;
insert into auth.flow_state (id, user_id, linking_target_id, provider_type, authentication_method, created_at)
select a.id, a.id, b.id, 'email', 'password', now() from fixtures a, fixtures b where a.n = 22 and b.n = 23;

select is(maintenance.prune_unused_users('--apply'), 0::bigint, 'skip protected accounts');
select is((select count(*) from auth.users join fixtures using (id) where n >= 13),
          11::bigint, 'preserve admin, SSO, deleted, banned, restored, MFA, passkey, storage, OAuth and flow accounts');

insert into auth.users (id, email, created_at)
values ('57f760c8-915f-46a9-8570-d8ab53df1121', 'internal-cleanup@example.test', '2000-01-01');
update public.profiles set username = 'gianpa@gmail.com'
where id = '57f760c8-915f-46a9-8570-d8ab53df1121';
select is(maintenance.prune_unused_users('--apply'), 0::bigint, 'retain unused internal accounts');
select is_empty(
  $$select * from public.get_monthly_signups('2000-02-01', '{57f760c8-915f-46a9-8570-d8ab53df1121}')
    where signup_month = '2000-01-01'$$,
  'an internal signup stays out of the external total after pruning'
);

select * from finish();
rollback;
