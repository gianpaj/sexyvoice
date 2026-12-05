-- The agent speaks with whatever Inworld voice a public voices row names,
-- for any caller. Only migrations and the service role write these rows,
-- and the app never updates one as a user, so drop the unused policy that
-- let a row's owner edit it.
drop policy if exists "Users can update own voices" on public.voices;
