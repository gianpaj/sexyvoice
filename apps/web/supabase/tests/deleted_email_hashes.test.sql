begin;
select plan(20);

select ok((select relrowsecurity from pg_class where oid = 'public.deleted_email_hashes'::regclass), 'RLS enabled');
select ok(not has_table_privilege('anon', 'public.deleted_email_hashes', 'select'), 'anonymous cannot read hashes');
select ok(not has_table_privilege('authenticated', 'public.deleted_email_hashes', 'select'), 'users cannot read hashes');
select ok(has_table_privilege('service_role', 'public.deleted_email_hashes', 'select'), 'admin can check hashes');

insert into auth.users (id, email, raw_user_meta_data)
values ('11111111-1234-4321-8888-123456789012', ' User@Example.com ',
        '{"email":"user@example.com","name":"Example","avatar_url":"photo"}');
update auth.users set encrypted_password = 'fixture' where id = '11111111-1234-4321-8888-123456789012';
insert into public.api_keys (user_id, key_hash, key_prefix, name)
values ('11111111-1234-4321-8888-123456789012', 'closure-test', 'prefix', 'test');
insert into auth.sessions (id, user_id, created_at)
values (gen_random_uuid(), '11111111-1234-4321-8888-123456789012', now());
update public.profiles set avatar_url = 'photo' where id = '11111111-1234-4321-8888-123456789012';
insert into auth.identities (user_id, provider_id, provider, identity_data)
values ('11111111-1234-4321-8888-123456789012', 'example-google', 'google',
        '{"sub":"example-google","email":"user@example.com","name":"Example"}');

select is((select amount::integer from public.credits where user_id = '11111111-1234-4321-8888-123456789012'), 10000, 'first signup gets the grant');

update auth.users set email = 'deleted+b4c9a289323b21a01c3e940f@deleted.sexyvoice.invalid'
where id = '11111111-1234-4321-8888-123456789012';
update auth.users set raw_app_meta_data = '{"account_deleted":true}' where id = '11111111-1234-4321-8888-123456789012';
set constraints all immediate;
select ok((select encrypted_password is null from auth.users where id = '11111111-1234-4321-8888-123456789012'), 'password removed');
select is((select is_active from public.api_keys where key_hash = 'closure-test'), false, 'closure revokes keys');
select throws_ok($$update public.api_keys set is_active = true where key_hash = 'closure-test'$$,
  '42501', 'Cannot activate API keys for a closed account', 'cannot reactivate keys');
select throws_ok($$insert into public.api_keys (user_id, key_hash, key_prefix, name)
  values ('11111111-1234-4321-8888-123456789012', 'new-test', 'prefix', 'test')$$,
  '42501', 'Cannot activate API keys for a closed account', 'cannot issue keys');
select is_empty($$select from auth.sessions where user_id = '11111111-1234-4321-8888-123456789012'$$, 'closure revokes sessions at commit');

select ok(exists(select from public.deleted_email_hashes where hash = 'b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514'), 'hash uses trimmed lowercase email');
select ok((select raw_user_meta_data ? 'deleted' and raw_user_meta_data - 'deleted' = '{}'::jsonb
  from auth.users where id = '11111111-1234-4321-8888-123456789012'), 'only the deletion timestamp remains');
select is((select identity_data from auth.identities where user_id = '11111111-1234-4321-8888-123456789012'),
  '{"sub":"example-google"}'::jsonb, 'only sub remains');
select ok((select username = 'deleted+b4c9a289323b21a01c3e940f@deleted.sexyvoice.invalid' and avatar_url is null
  from public.profiles where id = '11111111-1234-4321-8888-123456789012'), 'profile is anonymized');

insert into auth.users (id, email) values ('22222222-1234-4321-8888-123456789012', 'user@example.com');
insert into auth.identities (user_id, provider_id, provider, identity_data)
values ('22222222-1234-4321-8888-123456789012', 'example-google', 'google', '{"sub":"example-google","name":"Example"}');
select is((select amount::integer from public.credits where user_id = '22222222-1234-4321-8888-123456789012'), 0, 'returning signup starts at zero');
select is_empty($$select from public.credit_transactions where user_id = '22222222-1234-4321-8888-123456789012'$$, 'no repeat grant');

update auth.users set email = 'deleted+b4c9a289323b21a01c3e940f22222222123443218888123456789012@deleted.sexyvoice.invalid',
  raw_app_meta_data = '{"account_deleted":true}' where id = '22222222-1234-4321-8888-123456789012';
select is((select count(*) from public.deleted_email_hashes where hash = maintenance.email_hash('user@example.com')), 1::bigint, 'second deletion reuses the hash');

select is((select username from public.profiles where id = '22222222-1234-4321-8888-123456789012'),
  'deleted+b4c9a289323b21a01c3e940f22222222123443218888123456789012@deleted.sexyvoice.invalid', 'repeat deletion replaces username');
select is((select identity_data from auth.identities where user_id = '22222222-1234-4321-8888-123456789012'),
  '{"sub":"example-google"}'::jsonb, 'repeat deletion scrubs identity');
select throws_ok($$update auth.users set email = 'deleted+wrong@deleted.sexyvoice.invalid'
  where id = '22222222-1234-4321-8888-123456789012'$$, 'P0001', 'Deletion email does not match the account', 'reject a mismatched placeholder');

select * from finish();
rollback;
