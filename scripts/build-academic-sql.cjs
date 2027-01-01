const fs=require('fs');
const read=p=>fs.readFileSync(p,'utf8').replaceAll('\r\n','\n');
const path='supabase/sql/academic.sql',old=read(path),base=old.slice(0,old.indexOf('-- Preserve original'));
const seed=String.raw`-- Preserve original first-received time even if an author later replaces/deletes photos.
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
`;
let source=read('supabase/sql/photo_limits.sql');
let reserve=source.slice(source.indexOf('create function public.classroom_reserve_upload('),source.indexOf('revoke all on function')).replace('create function',()=> 'create or replace function').replace('previous.owner_norm<>owner',()=>"previous.purpose<>'submission' or previous.owner_norm<>owner").replace('and committed_at is null and expires_at>now();',()=>"and purpose='submission' and committed_at is null and expires_at>now();");
source=read('supabase/sql/administration.sql');
let commit=source.slice(source.indexOf('create or replace function public.classroom_commit_request('),source.indexOf('create function public.classroom_admin_usage')).replace('begin\n',()=>"begin\n perform 1 from public.classroom_state where id=1 for update;\n if finalize_upload is not null and not exists(select 1 from public.classroom_uploads where id=finalize_upload and received_at is not null and committed_at is null and expires_at>now()) then return false;end if;\n");
source=read('supabase/sql/social.sql');
let without=source.slice(source.indexOf('create or replace function public.classroom_without_work('),source.indexOf('create or replace function public.classroom_finish_hidden_work(')).replace("pre||'Likes')",()=>"pre||'Likes',pre||'WorkRevisions',pre||'WorkGrades',pre||'RevisionViews',pre||'TeacherFeedback')").replace('  end if;\n  outbox=',()=>"  elsif k=pre||'AcademicAudit' then\n   select coalesce(jsonb_agg(value order by ord),'[]') into v from jsonb_array_elements(v) with ordinality r(value,ord) where ord=1 or value->>4<>work_id;\n  end if;\n  outbox=");
let hidden=source.slice(source.indexOf('create or replace function public.classroom_finish_hidden_work('),source.indexOf('revoke all on function public.classroom_without_work')).replace('and submission_id=work_id returning bytes',()=>"and (submission_id=work_id or parent_work_id=work_id) returning bytes");
let outbound=source.slice(source.indexOf('create or replace function public.classroom_without_class_likes('),source.indexOf('create or replace function public.classroom_scrub_class_likes(')).replace("if k='Likes' or k~'_Likes$' then",()=>"if k in ('Likes','RevisionViews') or k~'_(Likes|RevisionViews)$' then");
fs.writeFileSync(path,base+seed+'\n'+[reserve,commit,without,hidden,outbound].join('\n'));
