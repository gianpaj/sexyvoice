-- A public voices row's model and name pick the provider voice that any
-- caller's call or chat uses. Catalog rows come from migrations and the
-- service role, and no app path updates a voice as its owner, so no
-- signed-in account may change one.
drop policy if exists "Users can update own voices" on public.voices;
