-- The only automatic deletion is an explicit teacher-requested class deletion.
-- Photo age alone never deletes a student's work.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
revoke all on all tables in schema net from public,anon,authenticated;
create or replace function public.classroom_enqueue_cleanup() returns bigint
language sql security invoker set search_path='' as $$
 select net.http_post(url:='https://crmprxlncvxrpqcqnzhv.supabase.co/functions/v1/classroom-api',headers:=jsonb_build_object('Content-Type','application/json','x-purge-key',(select properties->>'PURGE_JOB_KEY' from public.classroom_state where id=1)),body:='{"action":"__purgeDue"}'::jsonb,timeout_milliseconds:=90000);
$$;
revoke all on function public.classroom_enqueue_cleanup() from public,anon,authenticated;
grant execute on function public.classroom_enqueue_cleanup() to service_role;
select cron.schedule('classroom-purge-due','*/15 * * * *',
 $job$select net.http_post(
  url:='https://crmprxlncvxrpqcqnzhv.supabase.co/functions/v1/classroom-api',
  headers:=jsonb_build_object('Content-Type','application/json','x-purge-key',(select properties->>'PURGE_JOB_KEY' from public.classroom_state where id=1)),
  body:='{"action":"__purgeDue"}'::jsonb,
  timeout_milliseconds:=90000
 );$job$);
