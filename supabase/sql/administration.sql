alter table public.classroom_photo_budget add column if not exists observed_bytes bigint;
alter table public.classroom_photo_budget add column if not exists observed_at timestamptz;
-- This management credential is separate from classroom records and survives the last class.
update public.classroom_state set properties=properties||jsonb_build_object(
 'SCHOOL_ADMIN_DIGEST',encode(extensions.hmac('school-admin|'||(select (rows->1->>0)::jsonb->>'teacherPasscode' from public.classroom_sheets where name='Config'),properties->>'AUTH_PEPPER','sha256'),'hex'),
 'PURGE_JOB_KEY',gen_random_uuid()::text||gen_random_uuid()::text), revision=revision+1
where id=1 and not properties?'SCHOOL_ADMIN_DIGEST';
create table public.classroom_deleted_classes (
 class_id text primary key, class_name text not null, deleted_at timestamptz not null default now(),
 purge_after timestamptz not null default now()+interval '7 days',
 status text not null default 'pending' check(status in ('pending','purging','failed')),
 lease_until timestamptz, manifest jsonb not null default '{}', last_error text
);
alter table public.classroom_deleted_classes enable row level security;
revoke all on public.classroom_deleted_classes from public,anon,authenticated;
grant all on public.classroom_deleted_classes to service_role;
alter table public.classroom_uploads add column created_at timestamptz not null default now();
alter table public.classroom_uploads add column retain_until timestamptz not null default now()+interval '3 years';
alter table public.classroom_requests add column class_id text not null default '';
create or replace function public.classroom_commit_request(expected_revision bigint,changed_sheets jsonb,new_properties jsonb,backup_label text,request_id text,fingerprint text,result jsonb,finalize_upload uuid default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if not public.classroom_commit(expected_revision,changed_sheets,new_properties,backup_label) then return false; end if;
 insert into public.classroom_requests(id,fingerprint,response,class_id) values(request_id,fingerprint,result,coalesce(result->>'_requestClass',''));
 if finalize_upload is not null and coalesce((result->>'ok')::boolean,false) then update public.classroom_uploads set committed_at=now() where id=finalize_upload; end if;
 delete from public.classroom_requests where created_at<now()-interval '7 days';return true;
end; $$;
create function public.classroom_admin_usage() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('storage',coalesce((select storage_bytes from public.classroom_photo_budget where period='storage'),0),'observedBytes',(select observed_bytes from public.classroom_photo_budget where period='storage'),'observedAt',(select observed_at from public.classroom_photo_budget where period='storage'),
 'receivedBytes',coalesce((select sum(bytes) from public.classroom_uploads where received_at is not null),0),
 'month',to_char(timezone('UTC',now()),'YYYY-MM'),
 'writes',coalesce((select writes from public.classroom_photo_budget where period=to_char(timezone('UTC',now()),'YYYY-MM')),0),
 'reads',coalesce((select reads from public.classroom_photo_budget where period=to_char(timezone('UTC',now()),'YYYY-MM')),0),
 'egress',coalesce((select egress_bytes from public.classroom_photo_budget where period=to_char(timezone('UTC',now()),'YYYY-MM')),0),
 'databaseBytes',pg_database_size(current_database()),'retentionYears',3,'autoDelete',false,'checkedAt',now());
$$;
create function public.classroom_schedule_delete(expected_revision bigint,target_class text,target_name text,files jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare rev bigint; rec public.classroom_deleted_classes;
begin
 select revision into rev from public.classroom_state where id=1 for update;
 if rev<>expected_revision then return jsonb_build_object('ok',false,'error','busy');end if;
 insert into public.classroom_deleted_classes(class_id,class_name,manifest) values(target_class,target_name,files) on conflict do nothing;
 select * into rec from public.classroom_deleted_classes where class_id=target_class;
 update public.classroom_state set revision=revision+1 where id=1;
 return jsonb_build_object('ok',true,'purgeAfter',rec.purge_after);
end;$$;
create function public.classroom_restore_class(target_class text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare rec public.classroom_deleted_classes;
begin
 perform 1 from public.classroom_state where id=1 for update;
 select * into rec from public.classroom_deleted_classes where class_id=target_class for update;
 if not found then return jsonb_build_object('ok',false,'error','no_such_class');end if;
 if now()>=rec.purge_after or rec.status<>'pending' then return jsonb_build_object('ok',false,'error','recovery_expired');end if;
 delete from public.classroom_deleted_classes where class_id=target_class;
 update public.classroom_state set revision=revision+1 where id=1;
 return jsonb_build_object('ok',true);
end;$$;
create function public.classroom_claim_purge(target_class text) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update public.classroom_deleted_classes set status='purging',lease_until=now()+interval '3 minutes',last_error=null where class_id=target_class and purge_after<=now() and (lease_until is null or lease_until<now());
 return found;
end;$$;
create function public.classroom_remove_upload(upload_id uuid,target_class text) returns void language plpgsql security invoker set search_path='' as $$
declare freed bigint;
begin
 if not exists(select 1 from public.classroom_deleted_classes where class_id=target_class and status='purging' and purge_after<=now()) then raise exception 'not_due';end if;
 delete from public.classroom_uploads where id=upload_id and class_id=target_class returning bytes into freed;
 if freed is not null then update public.classroom_photo_budget set storage_bytes=greatest(0,storage_bytes-freed),observed_at=null where period='storage';end if;
end;$$;
create function public.classroom_sheet_belongs(sheet text,target_class text,sheets jsonb) returns boolean language sql immutable security invoker set search_path='' as $$
 select case when target_class<>'' then left(sheet,length(target_class)+1)=target_class||'_'
 else not exists(select 1 from jsonb_object_keys(sheets) k where k~'_Config$' and left(sheet,length(k)-6)=left(k,length(k)-7)||'_') end;
$$;
create function public.classroom_finish_purge(target_class text) returns boolean language plpgsql security invoker set search_path='' as $$
declare rec public.classroom_deleted_classes; all_sheets jsonb; item record; cleaned jsonb;
begin
 perform 1 from public.classroom_state where id=1 for update;
 select * into rec from public.classroom_deleted_classes where class_id=target_class for update;
 if not found or rec.purge_after>now() or rec.status<>'purging' or not coalesce((rec.manifest->>'legacyCleaned')::boolean,false) then return false;end if;
 if exists(select 1 from public.classroom_uploads where class_id=target_class) then return false;end if;
 select coalesce(jsonb_object_agg(name,rows),'{}') into all_sheets from public.classroom_sheets;
 delete from public.classroom_sheets where public.classroom_sheet_belongs(name,target_class,all_sheets);
 for item in select id,snapshot from public.classroom_backups loop
  select coalesce(jsonb_object_agg(key,value),'{}') into cleaned from jsonb_each(item.snapshot->'sheets') where not public.classroom_sheet_belongs(key,target_class,item.snapshot->'sheets');
  update public.classroom_backups set label=case when cleaned is distinct from item.snapshot->'sheets' then 'Classroom recovery backup' else label end,snapshot=jsonb_set(jsonb_set(item.snapshot,'{sheets}',cleaned),'{properties}',(select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(coalesce(item.snapshot->'properties','{}')) where case when target_class='' then key not in ('UPLOAD_FOLDER_ID','FOLDER_SHARED','PER_FILE_SHARING') else right(key,length(target_class)+2)<>'__'||target_class end)) where id=item.id;
 end loop;
 delete from public.classroom_requests where class_id=target_class or created_at<=rec.deleted_at;
 delete from public.classroom_rate_limits where expires_at<now();
 update public.classroom_state set revision=revision+1,properties=(select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(properties) where case when target_class='' then key not in ('UPLOAD_FOLDER_ID','FOLDER_SHARED','PER_FILE_SHARING') else right(key,length(target_class)+2)<>'__'||target_class end) where id=1;
 delete from public.classroom_deleted_classes where class_id=target_class;
 return true;
end;$$;
revoke all on function public.classroom_admin_usage(),public.classroom_schedule_delete(bigint,text,text,jsonb),public.classroom_restore_class(text),public.classroom_claim_purge(text),public.classroom_remove_upload(uuid,text),public.classroom_sheet_belongs(text,text,jsonb),public.classroom_finish_purge(text) from public,anon,authenticated;
grant execute on function public.classroom_admin_usage(),public.classroom_schedule_delete(bigint,text,text,jsonb),public.classroom_restore_class(text),public.classroom_claim_purge(text),public.classroom_remove_upload(uuid,text),public.classroom_sheet_belongs(text,text,jsonb),public.classroom_finish_purge(text) to service_role;

create index if not exists classroom_upload_class on public.classroom_uploads(class_id);
create index if not exists classroom_request_class on public.classroom_requests(class_id);
