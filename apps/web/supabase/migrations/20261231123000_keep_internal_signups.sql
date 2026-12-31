set search_path = '';

-- The anonymous pruning archive cannot exclude an internal account by ID.
create or replace view maintenance.unused_users with (security_invoker = true) as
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
  and not maintenance.is_internal_user(u.id)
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
