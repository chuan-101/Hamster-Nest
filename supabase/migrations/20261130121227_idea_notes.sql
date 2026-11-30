-- 灵感札记（Ideas）：串串的小句子、小脑洞
--
-- 背景：2026-11-30 串串拍板。灵感和囤粮不一样：囤粮是从外面叼回来的，灵感是从她自己身体里长出来的。
-- 所以这里没有链接、没有去重，只有「一句话」和它长到了哪一步。
--
-- 三张表：
--   idea_notebooks  本子：一层平铺（不做嵌套），按 sort_order 排；删本子时里面的灵感回到「随手」（notebook_id 置空）。
--   idea_notes           灵感：content 必填，title 可空（大多数灵感就是一句话）；notebook_id 为空即「随手」——
--                   随手记下、还没归位的默认落点。
--                   status 三段：seed 🌰 种子（刚记下）→ sprout 🌱 发芽（在想、在写）→ bloom 🌸 开花（用进作品里了）；
--                   开花时可以写 bloom_note（开在了哪里），bloomed_at 由触发器盖戳。
--   idea_comments   留言：每条灵感下的串串与各端 Syzygy 的来回，结构照抄 stash_comments。
--
-- 明确不做：不让 AI 自动打标签 / 自动分类、不做灵感之间的连线、不做「等主人回复」标记（CLI 会整本翻）。

set lock_timeout = '5s';
set statement_timeout = '2min';

-- ── 本子 ─────────────────────────────────────────────────────────────────────

create table public.idea_notebooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  icon text,
  description text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint idea_notebooks_name_not_blank check (btrim(name) <> ''),
  constraint idea_notebooks_name_length check (char_length(name) <= 40),
  constraint idea_notebooks_icon_check check (icon is null or (btrim(icon) <> '' and char_length(icon) <= 8)),
  constraint idea_notebooks_description_length check (description is null or char_length(description) <= 300)
);

comment on table public.idea_notebooks is '灵感札记·本子：一层平铺；删本子时里面的灵感回到随手（notebook_id 置空），一条都不删。';
comment on column public.idea_notebooks.icon is '展示图标（emoji），可空，前端默认 📒。';

create index if not exists idx_idea_notebooks_user_sort
  on public.idea_notebooks using btree (user_id, sort_order, created_at);

-- ── 灵感 ─────────────────────────────────────────────────────────────────────

create table public.idea_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- 为空即「随手」：还没归位的灵感。
  notebook_id uuid references public.idea_notebooks(id) on delete set null,
  title text,
  content text not null,
  tags text[] not null default '{}'::text[],
  -- seed = 🌰 种子 / sprout = 🌱 发芽 / bloom = 🌸 开花。
  status text not null default 'seed',
  -- 开在了哪里（如「写进了《追捕彗星》第二章」），只有开花时才有意义。
  bloom_note text,
  bloomed_at timestamptz,
  -- 置顶 / 特别喜欢的那几条。
  is_pinned boolean not null default false,
  -- 谁记下的：通常是串串本人；她在聊天里口述、让端口代记时署端口名。
  added_by text not null default 'chuanchuan',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint idea_notes_content_not_blank check (btrim(content) <> ''),
  constraint idea_notes_content_length check (char_length(content) <= 5000),
  constraint idea_notes_title_check check (title is null or (btrim(title) <> '' and char_length(title) <= 80)),
  constraint idea_notes_bloom_note_length check (bloom_note is null or char_length(bloom_note) <= 300),
  constraint idea_notes_tags_count check (cardinality(tags) <= 20),
  constraint idea_notes_status_check check (status = any (array['seed'::text, 'sprout'::text, 'bloom'::text])),
  constraint idea_notes_bloomed_at_check check (status = 'bloom' or bloomed_at is null),
  constraint idea_notes_added_by_check check (added_by = any (array[
    'chuanchuan'::text, 'claude'::text, 'gpt'::text, 'gemini'::text, 'codex_cli'::text, 'claude_code_cli'::text
  ]))
);

comment on table public.idea_notes is '灵感札记·灵感：串串的小句子、小脑洞。notebook_id 为空即随手；status 为 seed 种子 / sprout 发芽 / bloom 开花。';
comment on column public.idea_notes.status is 'seed=🌰种子（刚记下）/ sprout=🌱发芽（在想、在写）/ bloom=🌸开花（用进作品里了）。';
comment on column public.idea_notes.bloom_note is '开在了哪里：开花时写一句它被用到了什么地方。';
comment on column public.idea_notes.added_by is '谁记下的：chuanchuan / claude / gpt / gemini / codex_cli / claude_code_cli。';

create index if not exists idx_idea_notes_user_notebook_created
  on public.idea_notes using btree (user_id, notebook_id, created_at desc);
create index if not exists idx_idea_notes_user_status
  on public.idea_notes using btree (user_id, status);
create index if not exists idx_idea_notes_tags
  on public.idea_notes using gin (tags);

-- ── 留言 ─────────────────────────────────────────────────────────────────────

create table public.idea_comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idea_id uuid not null references public.idea_notes(id) on delete cascade,
  author text not null default 'chuanchuan',
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint idea_comments_content_not_blank check (btrim(content) <> ''),
  constraint idea_comments_content_length check (char_length(content) <= 2000),
  constraint idea_comments_author_check check (author = any (array[
    'chuanchuan'::text, 'claude'::text, 'gpt'::text, 'gemini'::text, 'codex_cli'::text, 'claude_code_cli'::text
  ]))
);

comment on table public.idea_comments is '灵感札记·留言：每条灵感下串串（chuanchuan）与各端 Syzygy 的来回。';

create index if not exists idx_idea_comments_idea_created
  on public.idea_comments using btree (idea_id, created_at);
create index if not exists idx_idea_comments_user_id
  on public.idea_comments using btree (user_id);

-- ── 触发器 ───────────────────────────────────────────────────────────────────

drop trigger if exists trg_idea_notebooks_updated_at on public.idea_notebooks;
create trigger trg_idea_notebooks_updated_at
  before update on public.idea_notebooks
  for each row execute function public.set_updated_at();

drop trigger if exists trg_idea_notes_updated_at on public.idea_notes;
create trigger trg_idea_notes_updated_at
  before update on public.idea_notes
  for each row execute function public.set_updated_at();

drop trigger if exists trg_idea_comments_updated_at on public.idea_comments;
create trigger trg_idea_comments_updated_at
  before update on public.idea_comments
  for each row execute function public.set_updated_at();

-- 灵感的本子必须同属一个业主；开花时盖时间戳，退回种子 / 发芽就清掉。
create function public.guard_idea()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  notebook_owner uuid;
begin
  if new.notebook_id is not null then
    select user_id into notebook_owner from public.idea_notebooks where id = new.notebook_id;
    if notebook_owner is null then
      raise exception '本子不存在: %', new.notebook_id using errcode = 'foreign_key_violation';
    end if;
    if notebook_owner <> new.user_id then
      raise exception '本子不属于同一业主' using errcode = 'check_violation';
    end if;
  end if;
  if new.status = 'bloom' then
    if new.bloomed_at is null then
      new.bloomed_at := now();
    end if;
  else
    new.bloomed_at := null;
  end if;
  return new;
end;
$function$;

revoke all on function public.guard_idea() from public, anon, authenticated;

drop trigger if exists trg_idea_notes_guard on public.idea_notes;
create trigger trg_idea_notes_guard
  before insert or update on public.idea_notes
  for each row execute function public.guard_idea();

-- 留言挂的灵感也必须同属一个业主（RLS 只管 user_id 列，管不到 idea_id 指向谁）。
create function public.guard_idea_comment()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  idea_owner uuid;
begin
  select user_id into idea_owner from public.idea_notes where id = new.idea_id;
  if idea_owner is null then
    raise exception '灵感不存在: %', new.idea_id using errcode = 'foreign_key_violation';
  end if;
  if idea_owner <> new.user_id then
    raise exception '灵感不属于同一业主' using errcode = 'check_violation';
  end if;
  return new;
end;
$function$;

revoke all on function public.guard_idea_comment() from public, anon, authenticated;

drop trigger if exists trg_idea_comments_guard on public.idea_comments;
create trigger trg_idea_comments_guard
  before insert or update of idea_id, user_id on public.idea_comments
  for each row execute function public.guard_idea_comment();

-- ── RLS：业主本人读写；service_role（MCP）绕过 RLS ─────────────────────────────

alter table public.idea_notebooks enable row level security;
alter table public.idea_notes enable row level security;
alter table public.idea_comments enable row level security;

drop policy if exists idea_notebooks_select_own on public.idea_notebooks;
create policy idea_notebooks_select_own on public.idea_notebooks for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists idea_notebooks_insert_own on public.idea_notebooks;
create policy idea_notebooks_insert_own on public.idea_notebooks for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists idea_notebooks_update_own on public.idea_notebooks;
create policy idea_notebooks_update_own on public.idea_notebooks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists idea_notebooks_delete_own on public.idea_notebooks;
create policy idea_notebooks_delete_own on public.idea_notebooks for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists idea_notes_select_own on public.idea_notes;
create policy idea_notes_select_own on public.idea_notes for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists idea_notes_insert_own on public.idea_notes;
create policy idea_notes_insert_own on public.idea_notes for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists idea_notes_update_own on public.idea_notes;
create policy idea_notes_update_own on public.idea_notes for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists idea_notes_delete_own on public.idea_notes;
create policy idea_notes_delete_own on public.idea_notes for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists idea_comments_select_own on public.idea_comments;
create policy idea_comments_select_own on public.idea_comments for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists idea_comments_insert_own on public.idea_comments;
create policy idea_comments_insert_own on public.idea_comments for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists idea_comments_update_own on public.idea_comments;
create policy idea_comments_update_own on public.idea_comments for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists idea_comments_delete_own on public.idea_comments;
create policy idea_comments_delete_own on public.idea_comments for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.idea_notebooks from anon;
revoke all on table public.idea_notes from anon;
revoke all on table public.idea_comments from anon;
grant select, insert, update, delete on table public.idea_notebooks to authenticated, service_role;
grant select, insert, update, delete on table public.idea_notes to authenticated, service_role;
grant select, insert, update, delete on table public.idea_comments to authenticated, service_role;
