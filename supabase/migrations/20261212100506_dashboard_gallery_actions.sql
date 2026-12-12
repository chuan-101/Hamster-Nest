-- T64 v5: artwork submissions are validated at the MCP boundary. No browser upload.
alter table public.dashboard_sections
  add constraint dashboard_section_icon check (icon in ('monitor','books','planet','ticket','book','pad','spark','scroll','floppy','butterfly','bookc')),
  add constraint dashboard_section_default check (default_collectible in ('monitor','books','planet','ticket','book','pad','spark','scroll','floppy','butterfly','bookc'));
alter table public.dashboard_items
  add constraint dashboard_item_icon check (collectible in ('monitor','books','planet','ticket','book','pad','spark','scroll','floppy','butterfly','bookc'));

create table public.dashboard_artworks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  section_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  title_en text not null check (char_length(btrim(title_en)) between 1 and 180),
  caption text not null default '' check (char_length(caption) <= 600),
  kind text not null check (kind in ('svg','ascii')),
  svg text not null check (octet_length(svg) between 1 and 65536),
  source text not null check (btrim(source) <> ''),
  drawn_on date not null default ((now() at time zone 'Asia/Shanghai')::date),
  created_at timestamptz not null default now(),
  unique(user_id,id),
  foreign key (user_id,section_id) references public.dashboard_sections(user_id,id) on delete cascade
);
create index dashboard_art_latest on public.dashboard_artworks(user_id,drawn_on desc,created_at desc,id);
create index dashboard_art_section on public.dashboard_artworks(user_id,section_id,drawn_on desc,created_at desc,id);

create table public.dashboard_art_slots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot text not null check (slot in ('front_fig1','front_lead','month')),
  artwork_id uuid,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id,slot),
  foreign key (user_id,artwork_id) references public.dashboard_artworks(user_id,id) on delete cascade
);
create index dashboard_slots_art on public.dashboard_art_slots(user_id,artwork_id);
create trigger dashboard_slot_stamp before insert or update on public.dashboard_art_slots
  for each row execute function public.dashboard_stamp();
alter table public.dashboard_artworks enable row level security;
alter table public.dashboard_art_slots enable row level security;
revoke all on public.dashboard_artworks,public.dashboard_art_slots from public,anon,authenticated,service_role;
grant select on public.dashboard_artworks to authenticated;
grant select,insert on public.dashboard_artworks to service_role;
grant select,insert,update(artwork_id) on public.dashboard_art_slots to authenticated;
grant select on public.dashboard_art_slots to service_role;
create policy dashboard_view_art on public.dashboard_artworks for select to authenticated
  using (user_id = (select auth.uid()));
create policy dashboard_assign_art on public.dashboard_art_slots for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- p_order is the complete ordered [{id,version}] list. Null section means all active sections.
create function public.dashboard_reorder(p_order jsonb, p_section_id uuid default null,
  p_plan_year integer default null, p_parent_id uuid default null)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  uid uuid := auth.uid();
  expected jsonb;
  actual jsonb;
  changed integer;
begin
  if uid is null or jsonb_typeof(p_order) is distinct from 'array' or jsonb_array_length(p_order) = 0
     or (p_section_id is null) <> (p_plan_year is null) or (p_section_id is null and p_parent_id is not null) then
    raise exception 'Invalid dashboard sort group' using errcode = '22023';
  end if;
  select jsonb_object_agg(e->>'id',e->'version') into expected from jsonb_array_elements(p_order) e;
  if p_section_id is null then
    select jsonb_object_agg(id,version) into actual from (
      select id,version from public.dashboard_sections where user_id=uid and not archived order by id for update
    ) s;
  else
    -- Lock the FK target before reading siblings so inserts cannot join during the sort.
    perform 1 from public.dashboard_sections where user_id=uid and id=p_section_id for update;
    select jsonb_object_agg(id,version) into actual from (
      select id,version from public.dashboard_items where user_id=uid and section_id=p_section_id
        and plan_year=p_plan_year and parent_id is not distinct from p_parent_id order by id for update
    ) i;
  end if;
  if actual is distinct from expected or (select count(*) from jsonb_object_keys(expected)) <> jsonb_array_length(p_order) then
    raise exception 'Dashboard group changed, reload before sorting' using errcode = '40001';
  end if;
  if p_section_id is null then
    update public.dashboard_sections s set sort_order=o.n-1
      from jsonb_array_elements(p_order) with ordinality o(e,n)
      where s.user_id=uid and s.id=(o.e->>'id')::uuid;
  else
    update public.dashboard_items i set sort_order=o.n-1
      from jsonb_array_elements(p_order) with ordinality o(e,n)
      where i.user_id=uid and i.id=(o.e->>'id')::uuid;
  end if;
  get diagnostics changed = row_count;
  if changed <> jsonb_array_length(p_order) then raise exception 'Sort failed' using errcode='40001'; end if;
  return changed;
end;
$$;

-- Only the guarded operation may physically delete. The private function checks auth.uid()
-- independently of RLS. Its public PostgREST wrapper runs with caller privileges.
revoke delete on public.dashboard_items from authenticated;
create schema if not exists private;
grant usage on schema private to authenticated;
create function private.dashboard_delete_checked(p_item_id uuid, p_confirmation jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  impact jsonb;
  ids uuid[];
  revisions text;
begin
  if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
  -- Block inserts referencing the root, then block progress appended to any child.
  perform 1 from public.dashboard_items where id=p_item_id and user_id=uid for update;
  if not found then raise exception 'Dashboard item not found' using errcode='P0002'; end if;
  select array_agg(id order by id), string_agg(id::text || ':' || version, ',' order by id)
    into ids, revisions from (
      select id,version from public.dashboard_items where user_id=uid
        and (id=p_item_id or parent_id=p_item_id) order by id for update
    ) i;
  select jsonb_build_object('item_id',p_item_id,'children',cardinality(ids)-1,
    'logs',count(*),'revision',md5(revisions || '/' || coalesce(string_agg(id::text,',' order by id),'')))
    into impact from public.dashboard_progress_logs where user_id=uid and item_id=any(ids);
  if p_confirmation is null then return impact; end if;
  if p_confirmation is distinct from impact then
    raise exception 'Dashboard item or impact changed, confirm again' using errcode='40001';
  end if;
  delete from public.dashboard_items where user_id=uid and id=p_item_id;
  return impact || '{"deleted":true}'::jsonb;
end;
$$;
create function public.dashboard_delete_item(p_item_id uuid,p_confirmation jsonb default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.dashboard_delete_checked(p_item_id,p_confirmation)
$$;
revoke all on function private.dashboard_delete_checked(uuid,jsonb),
  public.dashboard_delete_item(uuid,jsonb),public.dashboard_reorder(jsonb,uuid,integer,uuid)
  from public,anon,service_role,authenticated;
grant execute on function private.dashboard_delete_checked(uuid,jsonb),
  public.dashboard_delete_item(uuid,jsonb),public.dashboard_reorder(jsonb,uuid,integer,uuid)
  to authenticated;
