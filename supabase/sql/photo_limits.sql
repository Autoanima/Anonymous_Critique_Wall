-- Storage reservations are never automatically reset or credited on deletion.
-- Unreferenced objects still consume space until an audited reconciliation.
alter table public.classroom_uploads add column if not exists assignment text not null default '';
alter table public.classroom_uploads add column if not exists submission_id text;
alter table public.classroom_uploads add column if not exists received_at timestamptz;
create unique index if not exists classroom_upload_submission on public.classroom_uploads(class_id,submission_id);
create table public.classroom_photo_budget (
 period text primary key, storage_bytes bigint not null default 0,
 writes bigint not null default 0, reads bigint not null default 0,
 egress_bytes bigint not null default 0, observed_bytes bigint, observed_at timestamptz
);
alter table public.classroom_photo_budget enable row level security;
revoke all on public.classroom_photo_budget from public,anon,authenticated;
grant all on public.classroom_photo_budget to service_role;
insert into public.classroom_photo_budget(period) values('storage');
create function public.classroom_photo_meter(a integer,b integer,egress bigint default 0)
returns boolean language plpgsql security invoker set search_path='' as $$
declare cycle text:=to_char(timezone('UTC',now()),'YYYY-MM'); current_row public.classroom_photo_budget;
begin
 if a<0 or b<0 or egress<0 then return false; end if;
 insert into public.classroom_photo_budget(period) values(cycle) on conflict do nothing;
 select * into current_row from public.classroom_photo_budget where period=cycle for update;
 if current_row.writes+a>500000 or current_row.reads+b>300000 or current_row.egress_bytes+egress>3000000000 or (a>0 and (current_row.reads>=300000 or current_row.egress_bytes>=3000000000)) then return false; end if;
 update public.classroom_photo_budget set writes=writes+a,reads=reads+b,egress_bytes=egress_bytes+egress where period=cycle;
 return true;
end; $$;
create function public.classroom_reserve_upload(expected_revision bigint,upload_id uuid,
 target_class text,owner text,target_assignment text,submission text,photo_bytes integer,existing_count integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare rev bigint; previous public.classroom_uploads; allocated bigint; observed bigint; pending integer;
begin
 select revision into rev from public.classroom_state where id=1 for update;
 if rev<>expected_revision then return jsonb_build_object('ok',false,'error','busy'); end if;
 select * into previous from public.classroom_uploads where class_id=target_class and submission_id=submission;
 if found then
   if previous.owner_norm<>owner or previous.assignment<>target_assignment or previous.bytes<>photo_bytes then return jsonb_build_object('ok',false,'error','invalid_upload'); end if;
   if previous.expires_at<now() and previous.committed_at is null then return jsonb_build_object('ok',false,'error','upload_expired'); end if;
   return jsonb_build_object('ok',true,'id',previous.id);
 end if;
 if photo_bytes<1 or photo_bytes>5000000 or existing_count<0 then return jsonb_build_object('ok',false,'error','invalid_photo_size'); end if;
 select count(*) into pending from public.classroom_uploads where class_id=target_class and owner_norm=owner and assignment=target_assignment and committed_at is null and expires_at>now();
 if existing_count+pending>=3 then return jsonb_build_object('ok',false,'error','assignment_photo_limit'); end if;
 select storage_bytes,observed_bytes into allocated,observed from public.classroom_photo_budget where period='storage' for update;
 if pg_database_size(current_database())>=400000000 or greatest(allocated,coalesce(observed,0))+photo_bytes>8000000000 then return jsonb_build_object('ok',false,'error','photo_quota_reached'); end if;
 if not public.classroom_photo_meter(1,0,0) then return jsonb_build_object('ok',false,'error','photo_quota_reached'); end if;
 update public.classroom_photo_budget set storage_bytes=storage_bytes+photo_bytes where period='storage';
 insert into public.classroom_uploads(id,class_id,owner_norm,assignment,submission_id,bytes,mime,object_key)
 values(upload_id,target_class,owner,target_assignment,submission,photo_bytes,'image/jpeg',upload_id::text||'.jpg');
 return jsonb_build_object('ok',true,'id',upload_id);
end; $$;
revoke all on function public.classroom_photo_meter(integer,integer,bigint),public.classroom_reserve_upload(bigint,uuid,text,text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.classroom_photo_meter(integer,integer,bigint),public.classroom_reserve_upload(bigint,uuid,text,text,text,text,integer,integer) to service_role;
