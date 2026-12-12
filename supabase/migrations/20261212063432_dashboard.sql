-- T64: new empty workspace. No backfill from todos, event_threads or design fixtures.
create table public.dashboard_sections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  color text,
  icon text,
  default_collectible text,
  display_mode text not null default 'list' check (display_mode in ('list', 'route', 'gallery')),
  notes text not null default '',
  sort_order integer not null default 0,
  archived boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create table public.dashboard_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  section_id uuid not null,
  plan_year integer not null check (plan_year between 1 and 9999),
  parent_id uuid,
  title text not null check (btrim(title) <> ''),
  notes text not null default '',
  sort_order integer not null default 0,
  status text not null default 'pending' check (status in ('pending', 'completed')),
  scheduled_on date,
  start_month smallint,
  end_month smallint,
  tentative boolean not null default false,
  city text,
  completed_at timestamptz,
  receipt text,
  collectible text,
  source text not null default 'frontend' check (btrim(source) <> ''),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A child can only reference a root, including in multi-row or concurrent writes.
  is_root boolean generated always as (parent_id is null) stored,
  parent_must_be_root boolean generated always as (true) stored,
  unique (user_id, id),
  unique (user_id, section_id, plan_year, id, is_root),
  foreign key (user_id, section_id)
    references public.dashboard_sections (user_id, id) on delete cascade,
  constraint dashboard_items_parent_fk
    foreign key (user_id, section_id, plan_year, parent_id, parent_must_be_root)
    references public.dashboard_items (user_id, section_id, plan_year, id, is_root) on delete cascade,
  constraint dashboard_items_schedule check (
    (start_month is null and end_month is null
      and (scheduled_on is null or extract(year from scheduled_on) = plan_year))
    or (scheduled_on is null and start_month is not null and end_month is not null
      and start_month between 1 and 12 and end_month between start_month and 12)
  ),
  constraint dashboard_items_completion check (
    (status = 'pending' and completed_at is null and receipt is null)
    or (status = 'completed' and completed_at is not null)
  )
);

create table public.dashboard_progress_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  item_id uuid not null,
  entry_date date not null default ((now() at time zone 'Asia/Shanghai')::date),
  content text not null check (btrim(content) <> ''),
  source text not null default 'frontend' check (btrim(source) <> ''),
  created_at timestamptz not null default now(),
  foreign key (user_id, item_id) references public.dashboard_items (user_id, id) on delete cascade
);

create index dashboard_sections_order_idx on public.dashboard_sections (user_id, archived, sort_order, id);
create index dashboard_items_siblings_idx on public.dashboard_items (user_id, section_id, plan_year, parent_id, sort_order, id);
create index dashboard_items_year_idx on public.dashboard_items (user_id, plan_year, status, id);
create index dashboard_progress_logs_date_idx on public.dashboard_progress_logs (user_id, item_id, entry_date desc, created_at desc, id);

-- Clients filter updates by id + version. The server owns clocks and revisions.
create function public.dashboard_stamp() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := clock_timestamp();
    new.version := 1;
  else
    if (new.user_id, new.id) is distinct from (old.user_id, old.id) then
      raise exception 'Dashboard identity is immutable' using errcode = '23514';
    end if;
    new.created_at := old.created_at;
    new.version := old.version + 1;
  end if;
  new.updated_at := clock_timestamp();
  if tg_table_name = 'dashboard_items' then
    if tg_op = 'UPDATE' then
      if (new.section_id, new.plan_year, new.parent_id) is distinct from
         (old.section_id, old.plan_year, old.parent_id) then
        raise exception 'Dashboard item placement is immutable' using errcode = '23514';
      end if;
    end if;
    if new.status = 'pending' then
      new.completed_at := null;
      new.receipt := null;
    elsif tg_op = 'INSERT' then
      new.completed_at := new.updated_at;
    elsif old.status = 'completed' then
      new.completed_at := old.completed_at;
    else
      new.completed_at := new.updated_at;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.dashboard_stamp() from public, anon, authenticated, service_role;

create trigger dashboard_sections_stamp before insert or update on public.dashboard_sections
  for each row execute function public.dashboard_stamp();
create trigger dashboard_items_stamp before insert or update on public.dashboard_items
  for each row execute function public.dashboard_stamp();

alter table public.dashboard_sections enable row level security;
alter table public.dashboard_items enable row level security;
alter table public.dashboard_progress_logs enable row level security;

revoke all on public.dashboard_sections, public.dashboard_items, public.dashboard_progress_logs
  from public, anon, authenticated, service_role;
grant select, insert, update on public.dashboard_sections to authenticated;
grant select on public.dashboard_sections to service_role;
grant select, insert, update on public.dashboard_items to authenticated, service_role;
grant delete on public.dashboard_items to authenticated;
grant select, insert on public.dashboard_progress_logs to authenticated, service_role;

create policy dashboard_sections_owner on public.dashboard_sections for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy dashboard_items_owner on public.dashboard_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy dashboard_progress_owner on public.dashboard_progress_logs for select to authenticated
  using (user_id = (select auth.uid()));
create policy dashboard_progress_append on public.dashboard_progress_logs for insert to authenticated
  with check (user_id = (select auth.uid()));

comment on table public.dashboard_sections is 'T64 跨年板块。归档保留事项和进展。';
comment on table public.dashboard_items is '年度事项和细分项。按 id、user_id、version 条件更新。';
comment on table public.dashboard_progress_logs is '事项或细分项的逐条进展。取消完成时保留，随事项删除。';
