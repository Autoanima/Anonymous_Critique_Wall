-- Explicitly authorized retirement of numeric work ratings. Attendance is retained.
create or replace function public.classroom_retire_ratings(input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare k text; v jsonb; c jsonb; outbox jsonb:='{}';
begin
 for k,v in select key,value from jsonb_each(input) loop
  if k='Config' or k~'_Config$' then
   c=(v->1->>0)::jsonb;
   c=c-array['teacherScoresByWork','topicFitByWork','bonusByWork','bonusNotes','awardsByWork','returnedByWork','flaggedReviewers','legacyDefaultCriteria','peerReviewResetAt'];
   c=c||'{"criteria":[],"assignmentCriteria":{},"criteriaArchive":{},"socialOnly":true,"reviewsPerStudent":0,"revealMinReviewers":0,"revealMinReviews":0,"namesRevealedByAssignment":{},"gradeSource":"unconfigured"}'::jsonb;
   v=jsonb_build_array(v->0,jsonb_build_array(c::text));
  elsif k~'(^|_)Reviews($|_)' or k~'(^|_)(評分總表|評分進度|評分未達標名單|退回紀錄)$' then
   v=jsonb_build_array(v->0);
  elsif k~'(^|_)加扣分紀錄$' then
   select coalesce(jsonb_agg(value order by ord),'[]') into v from jsonb_array_elements(v) with ordinality r(value,ord) where ord=1 or coalesce(value->>5,'')='';
  end if;
  outbox=outbox||jsonb_build_object(k,v);
 end loop;
 return outbox;
end;$$;
revoke all on function public.classroom_retire_ratings(jsonb) from public,anon,authenticated;
grant execute on function public.classroom_retire_ratings(jsonb) to service_role;

do $$
declare all_sheets jsonb; pair record; name_prefix text; vis jsonb;
begin
 perform 1 from public.classroom_state where id=1 for update;
 select jsonb_object_agg(name,rows) into all_sheets from public.classroom_sheets;
 all_sheets=public.classroom_retire_ratings(all_sheets);
 for pair in select key,value from jsonb_each(all_sheets) loop
  update public.classroom_sheets set rows=pair.value where name=pair.key;
  if pair.key='Submissions' or pair.key~'_Submissions$' then
   name_prefix=left(pair.key,length(pair.key)-length('Submissions'));
   if not exists(select 1 from public.classroom_sheets where name=name_prefix||'Visibility') then
    select jsonb_build_array(jsonb_build_array('workId','visible','deleteAfter'))||coalesce(jsonb_agg(jsonb_build_array(r->>0,rn<=3,case when rn>3 then '2027-01-15T00:00:00+08:00' else '' end)),'[]') into vis
    from (select r,row_number() over(partition by r->>3,coalesce(r->>8,'') order by random()) rn from jsonb_array_elements(pair.value) with ordinality t(r,i) where i>1 and coalesce(r->>0,'')<>'') ranked;
    insert into public.classroom_sheets(name,rows) values(name_prefix||'Visibility',vis);
   end if;
  end if;
 end loop;
 update public.classroom_backups set snapshot=jsonb_set(snapshot,'{sheets}',public.classroom_retire_ratings(snapshot->'sheets'));
 delete from public.classroom_requests;
 update public.classroom_state set properties=properties||'{"SOCIAL_ONLY":"1"}',revision=revision+1 where id=1;
end;$$;

create or replace function public.classroom_without_work(input jsonb,target_class text,work_id text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare k text; v jsonb; outbox jsonb:='{}'; pre text:=case when target_class='' then '' else target_class||'_' end;
begin
 for k,v in select key,value from jsonb_each(input) loop
  if k in (pre||'Submissions',pre||'Visibility',pre||'Likes') then
   select coalesce(jsonb_agg(value order by ord),'[]') into v from jsonb_array_elements(v) with ordinality r(value,ord) where ord=1 or value->>0<>work_id;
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
 update public.classroom_backups set snapshot=jsonb_set(snapshot,'{sheets}',public.classroom_without_work(snapshot->'sheets',target_class,work_id));
 with removed as(delete from public.classroom_uploads where class_id=target_class and submission_id=work_id returning bytes) select coalesce(sum(bytes),0) into freed from removed;
 update public.classroom_photo_budget set storage_bytes=greatest(0,storage_bytes-freed),observed_at=null where period='storage';
 delete from public.classroom_requests where class_id=target_class;
 update public.classroom_state set revision=revision+1 where id=1;
 return true;
end;$$;
revoke all on function public.classroom_without_work(jsonb,text,text),public.classroom_finish_hidden_work(text,text) from public,anon,authenticated;
grant execute on function public.classroom_without_work(jsonb,text,text),public.classroom_finish_hidden_work(text,text) to service_role;
