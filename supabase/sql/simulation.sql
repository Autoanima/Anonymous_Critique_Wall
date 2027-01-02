-- Private simulation namespaces follow their source class's seven-day deletion.
create or replace function public.classroom_simulation_ids(target_class text) returns text[]
language plpgsql stable security invoker set search_path='' as $$
declare item record;cfg jsonb;ids text[]:=array[]::text[];
begin
 for item in select name,rows from public.classroom_sheets where name~'_Config$' loop
  begin cfg=(item.rows->1->>0)::jsonb;exception when others then continue;end;
  if cfg->>'simulation'='true' and cfg->>'simulationSource'=target_class then ids=array_append(ids,left(item.name,length(item.name)-7));end if;
 end loop;return ids;
end;$$;
create or replace function public.classroom_remove_upload(upload_id uuid,target_class text) returns void
language plpgsql security invoker set search_path='' as $$
declare freed bigint;targets text[];
begin
 if not exists(select 1 from public.classroom_deleted_classes where class_id=target_class and status='purging' and purge_after<=now()) then raise exception 'not_due';end if;
 targets=array[target_class]||public.classroom_simulation_ids(target_class);
 delete from public.classroom_uploads where id=upload_id and class_id=any(targets) returning bytes into freed;
 if freed is not null then update public.classroom_photo_budget set storage_bytes=greatest(0,storage_bytes-freed),observed_at=null where period='storage';end if;
end;$$;
create or replace function public.classroom_finish_purge(target_class text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare rec public.classroom_deleted_classes;all_sheets jsonb;item record;cleaned jsonb;targets text[];
begin
 perform 1 from public.classroom_state where id=1 for update;
 select * into rec from public.classroom_deleted_classes where class_id=target_class for update;
 if not found or rec.purge_after>now() or rec.status<>'purging' or not coalesce((rec.manifest->>'legacyCleaned')::boolean,false) then return false;end if;
 targets=array[target_class]||public.classroom_simulation_ids(target_class);
 if exists(select 1 from public.classroom_uploads where class_id=any(targets)) then return false;end if;
 select coalesce(jsonb_object_agg(name,rows),'{}') into all_sheets from public.classroom_sheets;
 delete from public.classroom_sheets where exists(select 1 from unnest(targets) c where public.classroom_sheet_belongs(name,c,all_sheets));
 for item in select id,snapshot from public.classroom_backups loop
  select coalesce(jsonb_object_agg(key,value),'{}') into cleaned from jsonb_each(item.snapshot->'sheets') where not exists(select 1 from unnest(targets) c where public.classroom_sheet_belongs(key,c,item.snapshot->'sheets'));
  update public.classroom_backups set label=case when cleaned is distinct from item.snapshot->'sheets' then 'Classroom recovery backup' else label end,
   snapshot=jsonb_set(jsonb_set(item.snapshot,'{sheets}',cleaned),'{properties}',(select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(coalesce(item.snapshot->'properties','{}')) where not exists(select 1 from unnest(targets) c where case when c='' then key in ('UPLOAD_FOLDER_ID','FOLDER_SHARED','PER_FILE_SHARING') else right(key,length(c)+2)='__'||c end))) where id=item.id;
 end loop;
 delete from public.classroom_requests where class_id=any(targets) or created_at<=rec.deleted_at;
 delete from public.classroom_rate_limits where expires_at<now();
 update public.classroom_state set revision=revision+1,properties=(select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(properties) where not exists(select 1 from unnest(targets) c where case when c='' then key in ('UPLOAD_FOLDER_ID','FOLDER_SHARED','PER_FILE_SHARING') else right(key,length(c)+2)='__'||c end)) where id=1;
 delete from public.classroom_deleted_classes where class_id=target_class;
 return true;
end;$$;
revoke all on function public.classroom_simulation_ids(text),public.classroom_remove_upload(uuid,text),public.classroom_finish_purge(text) from public,anon,authenticated;
grant execute on function public.classroom_simulation_ids(text),public.classroom_remove_upload(uuid,text),public.classroom_finish_purge(text) to service_role;
