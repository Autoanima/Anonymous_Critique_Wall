-- One-time transition explicitly requested by the teacher: existing missing
-- assignments start late this week, including students without equipment turns.
-- Future assignments keep the personal equipment deadline. Never alter originals.
do $$
declare item record;cfg jsonb;rules jsonb;rule jsonb;pre text;assignment text;missing jsonb;eq jsonb;week_start timestamptz;
begin
 perform 1 from public.classroom_state where id=1 for update;
 insert into public.classroom_backups(label,revision,snapshot)
 select 'Before academic v2 weekly lateness transition',revision,public.classroom_snapshot() from public.classroom_state where id=1;
 week_start=date_trunc('week',now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
 for item in select name,rows from public.classroom_sheets where name='Config' or name~'_Config$' loop
  pre=left(item.name,length(item.name)-length('Config'));cfg=(item.rows->1->>0)::jsonb;
  if cfg->>'academicV2MigratedAt' is not null then continue;end if;
  rules=coalesce(cfg#>'{academicPolicy,assignments}','{}');
  select (rows->1->>0)::jsonb into eq from public.classroom_sheets where name=pre||'Equipment';
  for assignment in select jsonb_array_elements_text(coalesce(cfg->'assignments','[]')) loop
   select coalesce(jsonb_agg(seat order by seat),'[]') into missing from (
    select distinct ltrim(member->>'seat','0') seat
    from jsonb_array_elements(coalesce(eq->'groups','[]')) g,jsonb_array_elements(coalesce(g->'members','[]')) member
    where ltrim(member->>'seat','0') not in ('','99')
    and not exists(select 1 from public.classroom_sheets s,jsonb_array_elements(s.rows) r
      where s.name=pre||'Submissions' and ltrim(r->>2,'0')=ltrim(member->>'seat','0') and r->>8=assignment)
   ) students;
   rule=coalesce(rules->assignment,jsonb_build_object('open',true,'openAt',now()));
   rules=jsonb_set(rules,array[assignment],rule||jsonb_build_object('legacyLateAt',week_start,'legacyLateSeats',missing));
  end loop;
  cfg=jsonb_set(cfg,'{academicPolicy}',jsonb_build_object('assignments',rules))||jsonb_build_object('academicV2MigratedAt',now());
  update public.classroom_sheets set rows=jsonb_set(item.rows,'{1,0}',to_jsonb(cfg::text)) where name=item.name;
 end loop;
 update public.classroom_state set revision=revision+1,updated_at=now() where id=1;
end;$$;
