-- The daily report can exceed PostgREST's eight-second default when
-- the signup and audio counts run together.
alter function public.get_monthly_signups(timestamptz, uuid[])
  set statement_timeout = '60s';

notify pgrst, 'reload schema';
