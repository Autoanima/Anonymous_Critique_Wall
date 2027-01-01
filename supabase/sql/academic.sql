-- New grading data uses private, class-scoped workbook sheets. No old grades restored.
alter table public.classroom_uploads add column if not exists purpose text not null default 'submission' check(purpose in ('submission','revision'));
alter table public.classroom_uploads add column if not exists parent_work_id text;
create index if not exists classroom_revision_parent on public.classroom_uploads(class_id,parent_work_id) where purpose='revision';

create or replace function public.classroom_reserve_revision(expected_revision bigint,upload_id uuid,target_class text,owner text,work_id text,request_key text,photo_bytes integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare rev bigint;previous public.classroom_uploads;allocated bigint;observed bigint;assignment text;pre text:=case when target_class='' then '' else target_class||'_' end;
begin
 select revision into rev from public.classroom_state where id=1 for update;
 if rev<>expected_revision then return jsonb_build_object('ok',false,'error','busy');end if;
 select r->>8 into assignment from public.classroom_sheets s,jsonb_array_elements(s.rows) r where s.name=pre||'Submissions' and r->>0=work_id and r->>3=owner;
 if assignment is null then return jsonb_build_object('ok',false,'error','no_work');end if;
 if photo_bytes<1 or photo_bytes>5000000 or request_key!~'^rev_[A-Za-z0-9_-]{8,100}$' then return jsonb_build_object('ok',false,'error','invalid_photo_size');end if;
 select * into previous from public.classroom_uploads where class_id=target_class and submission_id=request_key;
 if found then
  if previous.purpose<>'revision' or previous.owner_norm<>owner or previous.parent_work_id<>work_id or previous.bytes<>photo_bytes then return jsonb_build_object('ok',false,'error','invalid_upload');end if;
  if previous.expires_at<now() and previous.committed_at is null then return jsonb_build_object('ok',false,'error','upload_expired');end if;
  return jsonb_build_object('ok',true,'id',previous.id);
 end if;
 if exists(select 1 from public.classroom_uploads where class_id=target_class and parent_work_id=work_id and purpose='revision' and committed_at is null and expires_at>now()) then return jsonb_build_object('ok',false,'error','revision_pending');end if;
 select storage_bytes,observed_bytes into allocated,observed from public.classroom_photo_budget where period='storage' for update;
 if pg_database_size(current_database())>=400000000 or greatest(allocated,coalesce(observed,0))+photo_bytes>8000000000 or not public.classroom_photo_meter(1,0,0) then return jsonb_build_object('ok',false,'error','photo_quota_reached');end if;
 update public.classroom_photo_budget set storage_bytes=storage_bytes+photo_bytes where period='storage';
 insert into public.classroom_uploads(id,class_id,owner_norm,assignment,submission_id,bytes,mime,object_key,purpose,parent_work_id) values(upload_id,target_class,owner,assignment,request_key,photo_bytes,'image/jpeg',upload_id::text||'.jpg','revision',work_id);
 return jsonb_build_object('ok',true,'id',upload_id);
end;$$;

create or replace function public.classroom_revision_garbage(target_class text default null,work_id text default null) returns setof public.classroom_uploads language sql stable security invoker set search_path='' as $$
 select u.* from public.classroom_uploads u where u.purpose='revision' and (target_class is null or u.class_id=target_class) and (work_id is null or u.parent_work_id=work_id) and (u.committed_at is not null or u.expires_at<now()-interval '5 minutes') and not exists(
 select 1 from public.classroom_sheets s,jsonb_array_elements(s.rows) r where s.name=case when u.class_id='' then 'WorkRevisions' else u.class_id||'_WorkRevisions' end and r->>2=u.id::text) order by u.created_at limit 30;
$$;
create or replace function public.classroom_release_revision(upload_id uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare rec public.classroom_uploads;
begin
 perform 1 from public.classroom_state where id=1 for update;
 select * into rec from public.classroom_uploads where id=upload_id and purpose='revision' for update;
 if not found or (rec.committed_at is null and rec.expires_at>=now()-interval '5 minutes') then return false;end if;
 if exists(select 1 from public.classroom_sheets s,jsonb_array_elements(s.rows) r where s.name=case when rec.class_id='' then 'WorkRevisions' else rec.class_id||'_WorkRevisions' end and r->>2=rec.id::text) then return false;end if;
 delete from public.classroom_uploads where id=rec.id;
 update public.classroom_photo_budget set storage_bytes=greatest(0,storage_bytes-rec.bytes),observed_at=null where period='storage';return true;
end;$$;
revoke all on function public.classroom_reserve_revision(bigint,uuid,text,text,text,text,integer),public.classroom_revision_garbage(text,text),public.classroom_release_revision(uuid) from public,anon,authenticated;
grant execute on function public.classroom_reserve_revision(bigint,uuid,text,text,text,text,integer),public.classroom_revision_garbage(text,text),public.classroom_release_revision(uuid) to service_role;

-- Preserve original first-received time even if an author later replaces/deletes photos.
do $$
declare item record;history jsonb;pre text;cfg jsonb;rules jsonb;
begin
 perform 1 from public.classroom_state where id=1 for update;
 for item in select name,rows from public.classroom_sheets where name='Submissions' or name~'_Submissions$' loop
  pre=left(item.name,length(item.name)-length('Submissions'));
  select jsonb_build_array(jsonb_build_array('seat','assignment','firstAt'))||coalesce(jsonb_agg(jsonb_build_array(seat,assignment,first_at)),'[]') into history from(
   select ltrim(r->>2,'0') seat,coalesce(r->>8,'') assignment,min(case when r->>7~'^\d{12,14}$' then to_timestamp((r->>7)::numeric/1000) else (r->>7)::timestamptz end) first_at from jsonb_array_elements(item.rows) with ordinality t(r,i) where i>1 and coalesce(r->>0,'')<>'' group by 1,2
  ) grouped;
  insert into public.classroom_sheets(name,rows) values(pre||'SubmissionHistory',history) on conflict(name) do nothing;
 end loop;
 for item in select name,rows from public.classroom_sheets where name='Config' or name~'_Config$' loop
  cfg=(item.rows->1->>0)::jsonb;
  if not cfg?'academicPolicy' then
   select coalesce(jsonb_object_agg(a,jsonb_build_object('open',true,'openAt',now())),'{}') into rules from jsonb_array_elements_text(cfg->'assignments') a;
   cfg=cfg||jsonb_build_object('academicPolicy',jsonb_build_object('assignments',rules));
   update public.classroom_sheets set rows=jsonb_set(item.rows,'{1,0}',to_jsonb(cfg::text)) where name=item.name;
  end if;
 end loop;
 update public.classroom_state set properties=properties||'{"ACADEMIC_ENABLED":"1"}',revision=revision+1 where id=1;
end;$$;

create or replace function public.classroom_reserve_upload(expected_revision bigint,upload_id uuid,
 target_class text,owner text,target_assignment text,submission text,photo_bytes integer,existing_count integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare rev bigint; previous public.classroom_uploads; allocated bigint; observed bigint; pending integer;
begin
 select revision into rev from public.classroom_state where id=1 for update;
 if rev<>expected_revision then return jsonb_build_object('ok',false,'error','busy'); end if;
 select * into previous from public.classroom_uploads where class_id=target_class and submission_id=submission;
 if found then
   if previous.purpose<>'submission' or previous.owner_norm<>owner or previous.assignment<>target_assignment or previous.bytes<>photo_bytes then return jsonb_build_object('ok',false,'error','invalid_upload'); end if;
   if previous.expires_at<now() and previous.committed_at is null then return jsonb_build_object('ok',false,'error','upload_expired'); end if;
   return jsonb_build_object('ok',true,'id',previous.id);
 end if;
 if photo_bytes<1 or photo_bytes>5000000 or existing_count<0 then return jsonb_build_object('ok',false,'error','invalid_photo_size'); end if;
 select count(*) into pending from public.classroom_uploads where class_id=target_class and owner_norm=owner and assignment=target_assignment and purpose='submission' and committed_at is null and expires_at>now();
 if existing_count+pending>=3 then return jsonb_build_object('ok',false,'error','assignment_photo_limit'); end if;
 select storage_bytes,observed_bytes into allocated,observed from public.classroom_photo_budget where period='storage' for update;
 if pg_database_size(current_database())>=400000000 or greatest(allocated,coalesce(observed,0))+photo_bytes>8000000000 then return jsonb_build_object('ok',false,'error','photo_quota_reached'); end if;
 if not public.classroom_photo_meter(1,0,0) then return jsonb_build_object('ok',false,'error','photo_quota_reached'); end if;
 update public.classroom_photo_budget set storage_bytes=storage_bytes+photo_bytes where period='storage';
 insert into public.classroom_uploads(id,class_id,owner_norm,assignment,submission_id,bytes,mime,object_key)
 values(upload_id,target_class,owner,target_assignment,submission,photo_bytes,'image/jpeg',upload_id::text||'.jpg');
 return jsonb_build_object('ok',true,'id',upload_id);
end; $$;

create or replace function public.classroom_commit_request(expected_revision bigint,changed_sheets jsonb,new_properties jsonb,backup_label text,request_id text,fingerprint text,result jsonb,finalize_upload uuid default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from public.classroom_state where id=1 for update;
 if finalize_upload is not null and not exists(select 1 from public.classroom_uploads where id=finalize_upload and received_at is not null and committed_at is null and expires_at>now()) then return false;end if;
 if not public.classroom_commit(expected_revision,changed_sheets,new_properties,backup_label) then return false; end if;
 insert into public.classroom_requests(id,fingerprint,response,class_id) values(request_id,fingerprint,result,coalesce(result->>'_requestClass',''));
 if finalize_upload is not null and coalesce((result->>'ok')::boolean,false) then update public.classroom_uploads set committed_at=now() where id=finalize_upload; end if;
 delete from public.classroom_requests where created_at<now()-interval '7 days';return true;
end; $$;

create or replace function public.classroom_without_work(input jsonb,target_class text,work_id text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare k text; v jsonb; outbox jsonb:='{}'; pre text:=case when target_class='' then '' else target_class||'_' end;
begin
 for k,v in select key,value from jsonb_each(input) loop
  if k in (pre||'Submissions',pre||'Visibility',pre||'Likes',pre||'WorkRevisions',pre||'WorkGrades',pre||'RevisionViews',pre||'TeacherFeedback') then
   select coalesce(jsonb_agg(value order by ord),'[]') into v from jsonb_array_elements(v) with ordinality r(value,ord) where ord=1 or value->>0<>work_id;
  elsif k=pre||'AcademicAudit' then
   select coalesce(jsonb_agg(value order by ord),'[]') into v from jsonb_array_elements(v) with ordinality r(value,ord) where ord=1 or value->>4<>work_id;
  end if;
  outbox=outbox||jsonb_build_object(k,v);
 end loop;
 return outbox;
end;$$;

create or replace function public.classroom_finish_hidden_work(target_class text,work_id text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare pre text:=case when target_class='' then '' else target_class||'_' end; all_sheets jsonb; cleaned jsonb; item record; freed bigint;
begin
 perform 1 from public.classroom_state where id=1 for update;
 if not exists(select 1 from public.classroom_sheets s,jsonb_array_elements(s.rows) r where s.name=pre||'Visibility' and r->>0=work_id and r->>1='false' and (r->>2)::timestamptz<=now()) then return false;end if;
 select jsonb_object_agg(name,rows) into all_sheets from public.classroom_sheets;
 cleaned=public.classroom_without_work(all_sheets,target_class,work_id);
 for item in select key,value from jsonb_each(cleaned) where value is distinct from all_sheets->key loop update public.classroom_sheets set rows=item.value where name=item.key;end loop;
 update public.classroom_backups set snapshot=jsonb_set(snapshot,'{sheets}',public.classroom_without_work(snapshot->'sheets',target_class,work_id)) where snapshot->'sheets' is distinct from public.classroom_without_work(snapshot->'sheets',target_class,work_id);
 with removed as(delete from public.classroom_uploads where class_id=target_class and (submission_id=work_id or parent_work_id=work_id) returning bytes) select coalesce(sum(bytes),0) into freed from removed;
 update public.classroom_photo_budget set storage_bytes=greatest(0,storage_bytes-freed),observed_at=null where period='storage';
 delete from public.classroom_requests where class_id=target_class;
 update public.classroom_state set revision=revision+1 where id=1;
 return true;
end;$$;

create or replace function public.classroom_without_class_likes(input jsonb,target_class text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare k text;v jsonb;result jsonb:='{}';student_prefix text:='student|'||target_class||'|';
begin
 for k,v in select key,value from jsonb_each(input) loop
  if k in ('Likes','RevisionViews') or k~'_(Likes|RevisionViews)$' then
   select coalesce(jsonb_agg(value order by ord),'[]') into v from jsonb_array_elements(v) with ordinality r(value,ord) where ord=1 or (left(coalesce(value->>1,''),length(student_prefix))<>student_prefix and coalesce(value->>1,'')<>'teacher|'||target_class);
  end if;
  result=result||jsonb_build_object(k,v);
 end loop;return result;
end;$$;
