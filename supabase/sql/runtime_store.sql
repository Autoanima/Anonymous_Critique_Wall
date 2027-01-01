-- Apply after classroom_store.sql and before photo_limits.sql on a new project.
create table public.classroom_uploads (
 id uuid primary key, class_id text not null, owner_norm text not null,
 bytes integer not null check(bytes between 1 and 5000000), mime text not null,
 object_key text unique not null, expires_at timestamptz not null default now()+interval '30 minutes',
 committed_at timestamptz
);
create table public.classroom_requests (
 id text primary key, fingerprint text not null, response jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.classroom_uploads enable row level security;
alter table public.classroom_requests enable row level security;
revoke all on public.classroom_uploads,public.classroom_requests from public,anon,authenticated;
grant all on public.classroom_uploads,public.classroom_requests to service_role;
create function public.classroom_commit_request(expected_revision bigint,changed_sheets jsonb,
 new_properties jsonb,backup_label text,request_id text,fingerprint text,result jsonb,finalize_upload uuid default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if not public.classroom_commit(expected_revision,changed_sheets,new_properties,backup_label) then return false; end if;
 insert into public.classroom_requests(id,fingerprint,response) values(request_id,fingerprint,result);
 if finalize_upload is not null and coalesce((result->>'ok')::boolean,false) then
  update public.classroom_uploads set committed_at=now() where id=finalize_upload;
 end if;
 delete from public.classroom_requests where created_at<now()-interval '7 days';
 return true;
end; $$;
revoke all on function public.classroom_commit_request(bigint,jsonb,jsonb,text,text,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.classroom_commit_request(bigint,jsonb,jsonb,text,text,text,jsonb,uuid) to service_role;
