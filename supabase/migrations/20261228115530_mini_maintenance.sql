-- Single-owner installation. No public setter or client-controlled bypass.
begin;
set local lock_timeout = '5s';
create table private.mini_maintenance (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
alter table private.mini_maintenance enable row level security;
revoke all on private.mini_maintenance from public, anon, authenticated, service_role;
insert into private.mini_maintenance default values;

-- Serialize admission with the operator's UPDATE. A transaction already admitted
-- must commit/abort before cutover returns. A waiter sees the new value.
create function private.mini_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  paused boolean;
  cli constant text[] := array['codex_cli','claude_cli','gemini_cli'];
begin
  select enabled into strict paused from private.mini_maintenance where singleton for share;
  if not paused then return new; end if;

  if tg_table_name = 'messages' then
    if new.meta->>'lounge' = 'true' then
      if not coalesce(new.target_sender_keys && cli, false) then return new; end if;
      -- Retain the original recipients for request identity checks. A mixed
      -- post or an API completion must not be rolled back by an incidental @.
      if tg_op = 'UPDATE' or new.sender_key = 'api_syzygy'
         or exists (select from unnest(new.target_sender_keys) k where k <> all(cli)) then
        new.meta := new.meta || '{"mini_maintenance_skipped":true}'::jsonb;
        return new;
      end if;
    elsif tg_op <> 'INSERT' or new.role <> 'user' or not exists (
      select from public.sessions s where s.id=new.session_id and s.user_id=new.user_id and s.handler='cli'
    ) then return new;
    end if;
  elsif tg_table_name = 'lounge_messages' then
    -- Runs after lounge_legacy_to_canonical. Propagate the receipt to the PWA.
    if exists (select from public.messages m where m.id=new.id and m.meta->>'mini_maintenance_skipped'='true') then
      new.meta := coalesce(new.meta,'{}') || '{"mini_maintenance_skipped":true}'::jsonb;
      new.mentions := array(select k from unnest(new.mentions) k where k <> all(cli));
    end if;
    return new;
  end if;

  raise exception using errcode='HN001', message='Mini 维护中，本次请求未受理，也不会自动补发。';
end $$;
revoke all on function private.mini_guard() from public, anon, authenticated, service_role;

-- Include retries and direct PostgREST writes. Never gate terminal receipts.
create trigger mini_commands before insert or update of status on public.syzygy_commands
  for each row when (new.status in ('pending','running')) execute function private.mini_guard();
create trigger mini_tasks before insert or update of status,executor on public.agent_tasks
  for each row when (new.executor in ('codex_cli','claude_code_cli','gemini_cli')
    and new.status in ('pending','running')) execute function private.mini_guard();
create trigger mini_direct before insert or update of target_sender_keys on public.messages
  for each row when (new.role='user' or new.meta->>'lounge'='true') execute function private.mini_guard();
create trigger mini_legacy_receipt before insert on public.lounge_messages
  for each row execute function private.mini_guard();
create trigger mini_wake before insert or update of status,wake_at,next_wake_at on public.cli_wake_schedule
  for each row when (new.status in ('planned','queued') or (new.status='running' and new.next_wake_at is not null))
  execute function private.mini_guard();
create trigger mini_alarm before insert or update of status,trigger_at on public.scheduled_wakeup
  for each row when (new.status='pending') execute function private.mini_guard();
create trigger mini_music before insert or update of status on public.music_search_requests
  for each row when (new.status='pending') execute function private.mini_guard();
create trigger mini_print before insert or update of status on public.print_capsules
  for each row when (new.status='queued') execute function private.mini_guard();
create trigger mini_desktop before insert or update of status on public.codex_control
  for each row when (new.status='pending') execute function private.mini_guard();
create trigger mini_codex before insert or update of status on public.codex_tasks
  for each row when (new.status in ('pending','running')) execute function private.mini_guard();
create trigger mini_approval before insert or update of status on public.approval_requests
  for each row when (new.status in ('pending','approved')) execute function private.mini_guard();
create trigger mini_execution before insert or update of status on public.approval_executions
  for each row when (new.status in ('claimed','running')) execute function private.mini_guard();
create trigger mini_council before insert or update of proposal_status,executor on public.agent_council
  for each row when (new.proposal_status='approved' and new.executor in ('codex_cli','claude_code_cli'))
  execute function private.mini_guard();
create trigger mini_council_mentions before insert or update of message on public.agent_council
  for each row when (new.message ~* '@(codex_cli|claude_code_cli|gemini_cli)_syzygy')
  execute function private.mini_guard();

-- The immutable receipt also prevents a retry after reopening from delivering
-- previously skipped CLI mentions. Other targets keep normal routing semantics.
CREATE OR REPLACE FUNCTION private.lounge_route(p_message uuid, p_retry boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare m public.messages%rowtype; target text; dispatch jsonb; result jsonb:='[]'; begin
 select * into m from public.messages where id=p_message for update;
 if not found or m.meta->>'lounge' is distinct from 'true' then raise exception 'lounge source not found'; end if;
 if coalesce((m.meta->>'mention_depth')::int,0)>=2 and m.sender_key<>'chuanchuan' then
  update public.messages set meta=meta||'{"mention_stopped":"depth_limit"}'::jsonb where id=m.id;
  return result;
 end if;
 foreach target in array coalesce(m.target_sender_keys,'{}'::text[]) loop
  if target=m.sender_key or target not in ('gemini_cli','claude_cli','codex_cli','api_syzygy') then continue; end if;
  if target in ('gemini_cli','claude_cli','codex_cli') and m.meta->>'mini_maintenance_skipped'='true' then
   continue;
  end if;
  if target='api_syzygy' and m.meta->>'legacy_browser_api'='true' then continue; end if;
  dispatch:=private.lounge_prepare_target(m.user_id,m.session_id,coalesce(m.client_id,m.id),m.content,
     m.created_at,array[target],p_retry,true,m.id);
  -- A failed API reply is requeued only by an explicit retry.
  if p_retry and target='api_syzygy' and (dispatch->>'should_execute')::boolean then
   update public.messages set meta=(meta-'api_started_at')||'{"api_queue":"pending"}'::jsonb
     where id=(dispatch->'reply'->>'id')::uuid;
  end if;
  result:=result||jsonb_build_array(dispatch);
 end loop;
 perform private.lounge_kick();
 return result;
end $function$;
commit;
