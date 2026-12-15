-- pgTAP coverage for catalog voices.
--
-- Run against the migrated local Supabase database with:
--
--   pnpm test:db

begin;

select plan(3);

insert into auth.users (id, aud, role, email) values
  ('51515151-5151-4515-8515-515151515151', 'authenticated', 'authenticated', 'voice-owner@example.test');
insert into public.voices (id, user_id, name, language, model, feature, is_public) values
  ('52525252-5252-4525-8525-525252525252', '51515151-5151-4515-8515-515151515151',
    'Owned fixture', 'en', 'xai', 'call', false);

select results_eq(
  $$
    select cmd::text
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'voices'
  $$,
  $$ values ('SELECT'), ('SELECT') $$,
  'voices has only read policies'
);

set local role authenticated;
set local "request.jwt.claim.sub" = '51515151-5151-4515-8515-515151515151';

update public.voices
set is_public = true, model = 'inworld', name = 'someone__else'
where id = '52525252-5252-4525-8525-525252525252';

reset role;

select is(
  (
    select row(is_public, model, name)::text
    from public.voices
    where id = '52525252-5252-4525-8525-525252525252'
  ),
  row(false, 'xai', 'Owned fixture')::text,
  'an owner cannot publish their voice or change its provider voice'
);

select ok(
  (
    select relation.relrowsecurity
    from pg_catalog.pg_class relation
    where relation.oid = 'public.voices'::pg_catalog.regclass
  ),
  'voices has RLS enabled'
);

select * from finish();
rollback;
