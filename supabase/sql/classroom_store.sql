-- A versioned compatibility store preserves the existing workbook semantics while
-- moving every live read/write out of Google Sheets. Only the Edge service role
-- can reach this store; student and teacher authorization lives in the API.
create table public.classroom_state (
  id integer primary key check (id = 1),
  revision bigint not null default 0,
  properties jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.classroom_state(id) values (1);
create table public.classroom_sheets (
  name text primary key,
  rows jsonb not null check (jsonb_typeof(rows) = 'array')
);
create table public.classroom_backups (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  revision bigint not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
create table public.classroom_migration (
  id integer primary key check (id = 1),
  token_hash text not null,
  enabled boolean not null default true,
  expires_at timestamptz not null default now() + interval '2 days'
);
create table public.classroom_rate_limits (
  key text primary key,
  count integer not null,
  expires_at timestamptz not null
);
alter table public.classroom_state enable row level security;
alter table public.classroom_sheets enable row level security;
alter table public.classroom_backups enable row level security;
alter table public.classroom_migration enable row level security;
alter table public.classroom_rate_limits enable row level security;
revoke all on public.classroom_state, public.classroom_sheets, public.classroom_backups,
  public.classroom_migration, public.classroom_rate_limits from public, anon, authenticated;
grant all on public.classroom_state, public.classroom_sheets, public.classroom_backups,
  public.classroom_migration, public.classroom_rate_limits to service_role;

create function public.classroom_snapshot() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('revision',s.revision,'properties',s.properties,
    'sheets',coalesce((select jsonb_object_agg(t.name,t.rows) from public.classroom_sheets t),'{}'::jsonb))
  from public.classroom_state s where id=1;
$$;

create function public.classroom_commit(expected_revision bigint, changed_sheets jsonb,
  new_properties jsonb, backup_label text default null) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare current_revision bigint; item record;
begin
  select revision into current_revision from public.classroom_state where id=1 for update;
  if current_revision <> expected_revision then return false; end if;
  if backup_label is not null then
    insert into public.classroom_backups(label, revision, snapshot)
    values (backup_label,current_revision,public.classroom_snapshot());
  end if;
  for item in select key,value from jsonb_each(changed_sheets) loop
    insert into public.classroom_sheets(name,rows) values(item.key,item.value)
      on conflict(name) do update set rows=excluded.rows;
  end loop;
  update public.classroom_state set revision=revision+1, properties=new_properties,updated_at=now() where id=1;
  return true;
end; $$;

create function public.classroom_rate_limit(rate_key text, max_count integer, window_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare hits integer;
begin
  delete from public.classroom_rate_limits where expires_at<now();
  insert into public.classroom_rate_limits(key,count,expires_at)
  values(rate_key,1,now()+make_interval(secs=>window_seconds))
  on conflict(key) do update set count=public.classroom_rate_limits.count+1
  returning count into hits;
  return hits <= max_count;
end; $$;
revoke all on function public.classroom_snapshot(),
  public.classroom_commit(bigint,jsonb,jsonb,text),public.classroom_rate_limit(text,integer,integer)
  from public,anon,authenticated;
grant execute on function public.classroom_snapshot(),
  public.classroom_commit(bigint,jsonb,jsonb,text),public.classroom_rate_limit(text,integer,integer)
  to service_role;
