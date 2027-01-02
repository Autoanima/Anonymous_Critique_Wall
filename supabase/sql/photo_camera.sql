-- No public access grants. The existing private upload table keeps its RLS.
alter table public.classroom_uploads add column if not exists camera jsonb;
