-- Synthetic fixtures only. Run on an isolated schema clone without network access.
begin;
set local plpgsql.check_asserts = on;
set local statement_timeout = '12s';
do $$ begin
  if inet_server_addr() is not null or current_setting('listen_addresses') <> ''
     or exists (select from auth.users) then raise exception 'empty offline test cluster required'; end if;
end $$;
create or replace function public.notify_push_dispatch() returns trigger language plpgsql as $$begin return new; end$$;
create or replace function private.lounge_kick() returns void language plpgsql as $$begin return; end$$;
create function pg_temp.refused(q text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'expected maintenance rejection: %',q;
exception when sqlstate 'HN001' then
  assert sqlerrm like '%维护%';
end $$;
do $$
declare
  u uuid:=gen_random_uuid(); direct uuid; api uuid; sofa uuid; room uuid;
  mixed uuid:=gen_random_uuid(); task uuid; failed_reply uuid; running uuid; approval uuid;
  r jsonb; before_n int; k text; root_id uuid; old_id uuid;
begin
  assert not (select enabled from private.mini_maintenance);
  assert not has_table_privilege('authenticated','private.mini_maintenance','UPDATE');
  assert not has_table_privilege('service_role','private.mini_maintenance','UPDATE');
  assert not has_table_privilege('anon','private.mini_maintenance','SELECT');
  insert into auth.users(id) values(u);
  perform set_config('request.jwt.claim.sub',u::text,true);
  insert into public.sessions(user_id,title,handler,conversation_kind,routing_config)
    values(u,'fixture','cli','direct','{"participants":["chuanchuan","codex_cli"],"default_responder":"codex_cli"}') returning id into direct;
  insert into public.sessions(user_id,title,handler,conversation_kind,routing_config)
    values(u,'fixture','api','direct','{"participants":["chuanchuan","api_syzygy"],"default_responder":"api_syzygy"}') returning id into api;
  insert into public.lounge_sofas(user_id,name,kind) values(u,'fixture','custom') returning id,session_id into sofa,room;
  r:=public.conversation_dispatch_prepare_durable(u,direct,gen_random_uuid(),'allowed');
  task:=(r#>>'{task,id}')::uuid;
  assert task is not null;
  r:=public.lounge_dispatch_prepare(u,room,gen_random_uuid(),'@codex_cli test');
  failed_reply:=(r#>>'{dispatches,0,reply,id}')::uuid;
  assert failed_reply is not null;
  update public.messages set meta=meta||'{"delivery_state":"failed"}' where id=failed_reply;
  update public.syzygy_commands set status='failed',completed_at=now() where payload->>'reply_id'=failed_reply::text;
  update public.agent_tasks set status='failed',completed_at=now() where payload_json->>'reply_id'=failed_reply::text;
  insert into public.agent_tasks(user_id,command,executor,source,status,payload_json)
    values(u,'run_task','codex_cli','fixture','running','{"target_role":"codex_cli_syzygy"}') returning id into running;
  insert into public.approval_requests(user_id,title,source_actor,proposed_action)
    values(u,'fixture','fixture','{}') returning id into approval;
  insert into public.agent_council(user_id,entry_type,speaker,message,topic,proposal_status)
    values(u,'proposal','chuanchuan','fixture','fixture','open') returning id into root_id;
  insert into public.syzygy_commands(user_id,command_type,status,idempotency_key,payload) values
    (u,'run_task','failed','cli-runtime:claude-morning-share:2026-12-27',
     '{"source":"scheduled","scheduler_job":"claude-morning-share","task_type":"morning_share","target_role":"gemini_cli_syzygy","scheduled_trigger":{"name":"claude-morning-share","local_date":"2026-12-27"}}')
    returning id into old_id;
  select count(*) into before_n from public.messages;
  update private.mini_maintenance set enabled=true where singleton;
  perform pg_temp.refused(format('select public.conversation_dispatch_prepare_durable(%L,%L,gen_random_uuid(),%L)',u,direct,'refused'));
  perform pg_temp.refused(format('select public.conversation_direct_prepare(%L,%L,gen_random_uuid(),%L,%L,now())',u,direct,'refused','codex_cli'));
  foreach k in array array['@codex_cli','@Claude CLI','@gemini_cli'] loop
    perform pg_temp.refused(format('select public.lounge_dispatch_prepare(%L,%L,gen_random_uuid(),%L)',u,room,k));
  end loop;
  perform pg_temp.refused(format('select public.lounge_retry_reply(%L,%L)',u,failed_reply));
  assert (select meta->>'delivery_state'='failed' from public.messages where id=failed_reply);
  perform pg_temp.refused(format('insert into public.lounge_messages(sofa_id,sender,content) values(%L,%L,%L)',sofa,'chuanchuan','@codex_cli'));
  assert (select count(*)=before_n from public.messages);
  perform pg_temp.refused('select public.runtime_control_prepare(''wake'',''codex_cli_syzygy'',gen_random_uuid())');
  perform pg_temp.refused(format('select public.cli_schedule_action_alarm(%L,%L,now()+interval ''1 hour'')',u,running));
  perform pg_temp.refused(format('select public.enqueue_gemini_job_recoveries(%L)',u));
  perform pg_temp.refused(format('update public.syzygy_commands set status=''pending'' where id=%L',old_id));
  foreach k in array array['print_document','browser_opencli','run_task'] loop
    perform pg_temp.refused(format('insert into public.syzygy_commands(user_id,command_type) values(%L,%L)',u,k));
  end loop;
  perform pg_temp.refused(format('insert into public.music_search_requests(user_id,query) values(%L,''test'')',u));
  perform pg_temp.refused(format('insert into public.agent_tasks(user_id,command,source,executor) values(%L,''test'',''test'',''gemini_cli'')',u));
  perform pg_temp.refused(format('select public.respond_to_approval(%L,''approved'')',approval));
  perform pg_temp.refused(format('update public.agent_council set proposal_status=''approved'',executor=''codex_cli'' where id=%L',root_id));
  perform pg_temp.refused(format('update public.agent_council set message=''@claude_code_cli_syzygy'' where id=%L',root_id));
  perform pg_temp.refused(format('select public.council_app_mutate(gen_random_uuid(),%L::jsonb)',
    jsonb_build_object('action','decision','proposal_id',root_id,'expected_status','open',
      'expected_updated_at',(select updated_at from public.agent_council where id=root_id),
      'status','approved','executor','codex_cli')));
  assert not exists(select from app_private.council_app_requests where user_id=u);
  perform pg_temp.refused(format('insert into public.codex_control(user_id,action) values(%L,''sleep'')',u));
  perform pg_temp.refused(format('insert into public.codex_tasks(user_id,task) values(%L,''test'')',u));
  perform pg_temp.refused(format('insert into public.print_capsules(user_id,title,type,content,created_by) values(%L,''test'',''life_card'',''fixture'',''test'')',u));
  perform pg_temp.refused(format('insert into public.scheduled_wakeup(user_id,trigger_at,message,created_by) values(%L,now(),''fixture'',''test'')',u));
  perform pg_temp.refused(format('insert into public.approval_executions(user_id,approval_id,executor) values(%L,%L,''codex_cli'')',u,approval));
  set local role authenticated;
  perform pg_temp.refused('select public.runtime_control_prepare(''sleep'',''codex_cli_syzygy'',gen_random_uuid(),true)');
  reset role;
  set local role service_role;
  perform pg_temp.refused(format('select public.conversation_dispatch_prepare_durable(%L,%L,gen_random_uuid(),%L)',u,direct,'fixture'));
  reset role;
  assert (select proposal_status='open' from public.agent_council where id=root_id);
  update public.agent_council set proposal_status='approved',executor='client' where id=root_id;
  perform public.respond_to_approval(approval,'rejected');
  perform public.cli_schedule_action_alarm(u,running,null);
  perform public.conversation_dispatch_cancel_pending(u,task);
  assert (select status='cancelled' from public.agent_tasks where id=task);
  r:=public.conversation_dispatch_prepare_durable(u,api,gen_random_uuid(),'API');
  assert r->>'handler'='api' and (r->>'should_execute')::boolean;
  r:=public.lounge_dispatch_prepare(u,room,gen_random_uuid(),'plain text');
  assert r#>>'{dispatches,0,handler}'='api';
  update public.messages set content='@gemini_cli',meta=meta||'{"delivery_state":"completed"}' where id=(r#>>'{dispatches,0,reply,id}')::uuid;
  assert (select meta->>'mini_maintenance_skipped'='true' from public.messages where id=(r#>>'{dispatches,0,reply,id}')::uuid);
  r:=public.lounge_dispatch_prepare(u,room,mixed,'@codex_cli @api_syzygy');
  assert r#>>'{message,meta,mini_maintenance_skipped}'='true';
  assert jsonb_array_length(r->'dispatches')=1 and r#>>'{dispatches,0,handler}'='api';
  insert into public.lounge_messages(sofa_id,sender,content) values(sofa,'chuanchuan','@codex_cli @api_syzygy') returning meta into r;
  assert r->>'mini_maintenance_skipped'='true';
  assert not exists(select from public.syzygy_commands where status in ('pending','running'));
  assert not exists(select from public.music_search_requests);
  insert into public.agent_tasks(user_id,executor,command,status,source) values(u,'edge_function','fixture','pending','fixture');
  update public.agent_tasks set status='failed',completed_at=now() where id=running;
  assert (select status='failed' from public.agent_tasks where id=running);
  assert not exists(select from public.cli_wake_schedule where status in ('planned','queued'));
  update private.mini_maintenance set enabled=false where singleton;
  r:=public.lounge_dispatch_prepare(u,room,mixed,'@codex_cli @api_syzygy');
  assert (r->>'duplicate')::boolean and not exists(select from public.syzygy_commands where status='pending');
  r:=public.conversation_dispatch_prepare_durable(u,direct,gen_random_uuid(),'reopened');
  assert (r->>'should_execute')::boolean and (select count(*)=1 from public.syzygy_commands where status='pending');
  raise notice 'maintenance admission, cancellation, mixed routing and reopen passed';
end $$;
rollback;
