-- Transactional integration probe. Synthetic tasks and feed rows never commit.
begin;
do $probe$
declare
 owner_id uuid; cmd uuid:=gen_random_uuid(); task uuid:=gen_random_uuid(); d date:='2099-01-04';
 job jsonb; first_result jsonb; second_result jsonb; overview uuid; version timestamptz;
 draft jsonb:=jsonb_build_object('title','weekly probe','summary','test','content','test content',
  'summary_json','{"timeline":"test"}'::jsonb,'highlights','["a","b","c"]'::jsonb,
  'overview',E'# month\n## A\nabc\n## B\nabc\n## C\nabc');
begin
 select user_id into strict owner_id from public.agent_settings where agent_mode is distinct from 'paused' limit 1;
 if extract(isodow from d)<>7 then raise exception 'bad fixture date';end if;
 job:=jsonb_build_object('target_role','gemini_cli_syzygy','task_type','weekly_digest','source','scheduled',
   'scheduled_trigger',jsonb_build_object('local_date',d,'name','claude-weekly-digest'));
 insert into public.syzygy_commands(id,user_id,command_type,status,payload,idempotency_key)
 values(cmd,owner_id,'run_task','running',job,'cli-runtime:claude-weekly-digest:'||d);
 insert into public.agent_tasks(id,user_id,source,executor,command,status,correlation_id,payload_json)
 values(task,owner_id,'scheduled','gemini_cli','run_cli_runtime_task','running',cmd,job||jsonb_build_object('runtime_time_context',job));
 begin
  perform public.commit_gemini_weekly_digest(task,d+7,draft,null,null,'{}','test',now());
  raise exception 'wrong date accepted';
 exception when no_data_found then null; end;
 begin
  perform public.commit_gemini_weekly_digest(task,d,draft,gen_random_uuid(),now(),'{}','test',now());
  raise exception 'wrong version accepted';
 exception when raise_exception then if sqlerrm<>'weekly overview changed' then raise;end if; end;
 begin
  perform public.commit_gemini_weekly_digest(task,d,draft,null,null,array[gen_random_uuid()],'test',now());
  raise exception 'unknown source accepted';
 exception when raise_exception then if sqlerrm<>'weekly sources changed' then raise;end if; end;
 -- Invalid old coverage forces a failure *after* inserting both digest and card.
 insert into public.agent_feed_items(user_id,type,title,content,content_format,source,created_by,metadata)
 values(owner_id,'monthly_overview','test','test','markdown','cli_monthly_overview','syzygy',
 '{"month":"2099-01","status":"active","source_feed_ids":{}}') returning id,updated_at into overview,version;
 begin
  perform public.commit_gemini_weekly_digest(task,d,draft,overview,version,'{}','test',now());
  raise exception 'invalid coverage accepted';
 exception when invalid_parameter_value then null; end;
 if exists(select from public.weekly_digest where user_id=owner_id and week_end=d)
   or exists(select from public.agent_feed_items where metadata->>'agent_task_id'=task::text)
   then raise exception 'partial write';end if;
 update public.agent_feed_items set metadata=metadata-'source_feed_ids' where id=overview returning updated_at into version;
 first_result:=public.commit_gemini_weekly_digest(task,d,draft,overview,version,'{}','test',now());
 second_result:=public.commit_gemini_weekly_digest(task,d,draft,null,null,'{}','test',now());
 if second_result->>'already_complete' is distinct from 'true' or first_result->>'feed_id' is distinct from second_result->>'feed_id'
  or (public.gemini_job_products(owner_id,'weekly_digest',d)->'missing') is distinct from '[]'::jsonb
  or (select payload_json->'weekly_digest_receipt' from public.agent_tasks where id=task) is distinct from first_result
  or (select count(*) from public.agent_feed_items where metadata->>'agent_task_id'=task::text)<>1
  then raise exception 'invalid weekly receipt';end if;
-- A fresh month without an overview also commits all three products.
 d:='2099-02-01'; cmd:=gen_random_uuid(); task:=gen_random_uuid();
 job:=jsonb_set(job,'{scheduled_trigger,local_date}',to_jsonb(d));
 insert into public.syzygy_commands(id,user_id,command_type,status,payload,idempotency_key)
 values(cmd,owner_id,'run_task','running',job,'cli-runtime:claude-weekly-digest:'||d);
 insert into public.agent_tasks(id,user_id,source,executor,command,status,correlation_id,payload_json)
 values(task,owner_id,'scheduled','gemini_cli','run_cli_runtime_task','running',cmd,job||jsonb_build_object('runtime_time_context',job));
 perform public.commit_gemini_weekly_digest(task,d,draft,null,null,'{}','test',now());
 if (public.gemini_job_products(owner_id,'weekly_digest',d)->'missing') is distinct from '[]'::jsonb then
  raise exception 'first weekly products incomplete';
 end if;
end $probe$;
rollback;
