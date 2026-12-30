create table public.deleted_email_hashes (
  hash text primary key,
  deleted_at timestamptz not null default now()
);
alter table public.deleted_email_hashes enable row level security;
revoke all on public.deleted_email_hashes from public, anon, authenticated, service_role;
grant select, insert, update on public.deleted_email_hashes to service_role;

create function maintenance.email_hash(email text)
returns text language sql immutable strict set search_path = ''
as $$
  select encode(sha256(convert_to(lower(trim(email)), 'UTF8')), 'hex')
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  initial_credits integer := 10000;
begin
  insert into public.profiles (id, username) values (new.id, new.email);

  if exists (select from public.deleted_email_hashes where hash = maintenance.email_hash(new.email)) then
    initial_credits := 0;
  else
    insert into public.credit_transactions (user_id, amount, type, description, created_at)
    values (new.id, initial_credits, 'freemium', 'Initial user credits', now());
  end if;

  insert into public.credits (user_id, amount) values (new.id, initial_credits);
  return new;
end;
$$;

-- Auth merges metadata and can rewrite identities after updating the email.
-- Finish cleanup at commit so signup cannot race the hash insert.
create function maintenance.anonymize_deleted_account()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  email_hash text := maintenance.email_hash(old.email);
  prefix text := 'deleted+' || left(email_hash, 24);
begin
  if not exists (
    select from auth.users where id = new.id and raw_app_meta_data ->> 'account_deleted' = 'true'
  ) then
    return null;
  end if;

  if new.email not in (prefix || '@deleted.sexyvoice.invalid',
                       prefix || replace(new.id::text, '-', '') || '@deleted.sexyvoice.invalid') then
    raise exception 'Deletion email does not match the account';
  end if;

  insert into public.deleted_email_hashes (hash) values (email_hash)
  on conflict (hash) do update set deleted_at = now();

  delete from auth.sessions where user_id = new.id;
  update public.api_keys set is_active = false where user_id = new.id and is_active;

  update auth.users
  set raw_user_meta_data = jsonb_build_object('deleted', now()),
      encrypted_password = null, email_change = '', email_change_token_new = '',
      email_change_token_current = ''
  where id = new.id;

  -- Release the provider login so OAuth creates a new account on return.
  update auth.identities
  set identity_data = jsonb_build_object('sub', identity_data -> 'sub'),
      provider_id = case when provider = 'email' then provider_id else id::text end
  where user_id = new.id;

  update public.profiles set username = new.email, avatar_url = null where id = new.id;
  return null;
end;
$$;

revoke all on function maintenance.anonymize_deleted_account() from public, anon, authenticated;
create constraint trigger anonymize_deleted_account
after update of email on auth.users
deferrable initially deferred for each row
when (old.email is distinct from new.email and new.email like 'deleted+%@deleted.sexyvoice.invalid')
execute function maintenance.anonymize_deleted_account();

-- A JWT issued before closure can still reach PostgREST until it expires.
create function maintenance.require_open_api_key_account()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  closed boolean;
begin
  select raw_app_meta_data ->> 'account_deleted' = 'true' into closed
  from auth.users where id = new.user_id for share;
  if closed then
    raise exception 'Cannot activate API keys for a closed account' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function maintenance.require_open_api_key_account() from public, anon, authenticated;
create trigger require_open_api_key_account
before insert or update of is_active, user_id on public.api_keys
for each row when (new.is_active)
execute function maintenance.require_open_api_key_account();
