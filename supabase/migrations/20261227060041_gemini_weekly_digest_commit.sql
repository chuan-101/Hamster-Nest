-- Only the worker can commit. The task and its command own the date and identity.
create function public.commit_gemini_weekly_digest(
 p_task uuid, p_date date, p_draft jsonb, p_overview_id uuid, p_overview_version timestamptz,
 p_sources uuid[], p_revision text, p_read_at timestamptz
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 owner_id uuid; month_key text := to_char(p_date,'YYYY-MM'); monday date := p_date-6;
 overview public.agent_feed_items; state jsonb; card uuid; digest uuid;
 covered jsonb; meta jsonb; receipt jsonb; highlights text[]; themes int; source_count int;
begin
 if p_date is null or extract(isodow from p_date) <> 7 then raise exception 'weekly date must be Sunday'; end if;
 select t.user_id into strict owner_id from public.agent_tasks t
 join public.syzygy_commands c on c.id=t.correlation_id and c.user_id=t.user_id
 where t.id=p_task and t.status='running' and t.executor='gemini_cli'
   and t.payload_json->>'task_type'='weekly_digest'
   and t.payload_json->>'target_role'='gemini_cli_syzygy'
   and t.payload_json#>>'{runtime_time_context,scheduled_trigger,local_date}'=p_date::text
   and coalesce(t.payload_json->>'dry_run','false')='false'
   and c.status='running' and c.command_type='run_task'
   and c.payload->>'task_type'='weekly_digest' and c.payload->>'target_role'='gemini_cli_syzygy'
   and c.payload#>>'{scheduled_trigger,local_date}'=p_date::text
   and c.payload#>>'{scheduled_trigger,name}'='claude-weekly-digest'
   and ((c.payload->>'source'='scheduled' and c.idempotency_key='cli-runtime:claude-weekly-digest:'||p_date)
        or c.payload->>'source'='manual_retry')
 for update of c,t;
 if exists(select 1 from public.agent_settings where user_id=owner_id and agent_mode='paused') then
  raise exception 'scheduler paused';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(owner_id::text||':feed:'||month_key,0));
 begin
  select * into strict overview from public.agent_feed_items where user_id=owner_id and type='monthly_overview'
    and metadata->>'month'=month_key and metadata->>'status'='active' and status in ('read','unread') for update;
 exception when no_data_found then null;
 end;
 state:=public.gemini_job_products(owner_id,'weekly_digest',p_date);
 -- A lost RPC reply can safely be retried, even with the original snapshot.
 if state->'missing'='[]'::jsonb then
  return jsonb_build_object('date',p_date,'feed_id',state#>>'{card,id}','digest_id',state#>>'{digest,id}',
    'overview_id',overview.id,'already_complete',true);
 end if;
 if state->'card'<>'null'::jsonb or state->'digest'<>'null'::jsonb then
  raise exception 'partial weekly products require missing-only recovery';
 end if;
 if overview.id is distinct from p_overview_id or overview.updated_at is distinct from p_overview_version then
  raise exception 'weekly overview changed';
 end if;
 if p_read_at is null or p_sources is null or coalesce(p_revision,'')='' then raise exception 'missing weekly snapshot'; end if;
 -- Lock the supplied same-month sources and reject deleted, edited or foreign rows.
 perform 1 from public.agent_feed_items where user_id=owner_id and id=any(p_sources)
  and type in ('morning_share','daily_card','reading_assist','weekly_card','dev_log') and status in ('read','unread')
  and (visible_from at time zone 'Asia/Shanghai')::date between greatest(monday,date_trunc('month',p_date::timestamp)::date) and p_date
  and visible_from<=p_read_at and created_at<=p_read_at and updated_at<=p_read_at order by id for share;
 get diagnostics source_count = row_count;
 if source_count<>cardinality(p_sources) then raise exception 'weekly sources changed'; end if;
 select count(*) into themes from regexp_matches(p_draft->>'overview','^##[[:blank:]]+[^[:space:]]','gm');
 if jsonb_typeof(p_draft->'summary_json') is distinct from 'object' or p_draft->'summary_json'='{}'::jsonb
    or jsonb_typeof(p_draft->'highlights') is distinct from 'array'
    or coalesce(length(btrim(p_draft->>'title')),0) not between 1 and 200
    or coalesce(length(btrim(p_draft->>'summary')),0) not between 1 and 1000
    or coalesce(length(btrim(p_draft->>'content')),0) not between 1 and 10000
    or coalesce(length(btrim(p_draft->>'overview')),0) not between 1 and 40000
    or themes not between 3 and 6 then raise exception 'invalid weekly draft'; end if;
 select array_agg(value order by ord) into highlights from jsonb_array_elements_text(p_draft->'highlights') with ordinality h(value,ord);
 if coalesce(cardinality(highlights),0) not between 3 and 5 or exists(
   select 1 from jsonb_array_elements(p_draft->'highlights') h where jsonb_typeof(h)<>'string' or length(btrim(h#>>'{}')) not between 1 and 1000
 ) then raise exception 'invalid weekly highlights'; end if;

 insert into public.weekly_digest(user_id,week_start,week_end,digest_json,digest_text,highlights)
 values(owner_id,monday,p_date,(p_draft->'summary_json')||jsonb_build_object(
   'week_start',monday,'week_end',p_date,'as_of',p_read_at,'timezone','Asia/Shanghai'),p_draft->>'content',highlights)
 returning id into digest;
 meta:=jsonb_build_object('local_date',p_date,'week_start',monday,'week_end',p_date,'as_of',p_read_at,
    'agent_task_id',p_task,'executor','gemini_cli_syzygy');
 insert into public.agent_feed_items(user_id,type,title,summary,content,content_format,priority,source,created_by,metadata,related_table,related_id)
 values(owner_id,'weekly_card',p_draft->>'title',p_draft->>'summary',p_draft->>'content','markdown','high',
   'cli_weekly_review','syzygy',meta,'weekly_digest',digest) returning id into card;

 select jsonb_agg(distinct id order by id) into covered from (
   select value as id from jsonb_array_elements_text(coalesce(overview.metadata->'source_feed_ids','[]'))
   union all select unnest(p_sources)::text union all select card::text
 ) ids;
 meta:=coalesce(overview.metadata,'{}')||jsonb_build_object('month',month_key,'status','active',
   'source_feed_ids',covered,'source_feed_count',jsonb_array_length(covered),
   'source_weekly_digest_ids',coalesce(overview.metadata->'source_weekly_digest_ids','[]')||to_jsonb(digest::text),
   'feed_context_revision',p_revision,'feed_context_fetched_at',p_read_at,'last_compacted_at',now(),
   'updated_by','gemini_cli','last_updated_date',p_date,'theme_count',themes,
   'source_types',jsonb_build_array('morning_share','daily_card','reading_assist','weekly_card','dev_log'));
 if overview.id is null then
  insert into public.agent_feed_items(user_id,type,title,content,content_format,source,created_by,metadata)
  values(owner_id,'monthly_overview',to_char(p_date,'YYYY年FMMM月')||' 月度概览',p_draft->>'overview','markdown',
    'cli_monthly_overview','syzygy',meta) returning * into overview;
 else
  update public.agent_feed_items set content=p_draft->>'overview',metadata=meta where id=overview.id and user_id=owner_id;
 end if;
 state:=public.gemini_job_products(owner_id,'weekly_digest',p_date);
 if state->'missing' is distinct from '[]'::jsonb then raise exception 'incomplete weekly products'; end if;
 receipt:=jsonb_build_object('date',p_date,'digest_id',digest,'feed_id',card,'overview_id',overview.id,
    'source_feed_count',jsonb_array_length(covered));
 update public.agent_tasks set payload_json=payload_json||jsonb_build_object('weekly_digest_receipt',receipt,'feed_id',card)
 where id=p_task;
 return receipt;
end $$;
revoke all on function public.commit_gemini_weekly_digest(uuid,date,jsonb,uuid,timestamptz,uuid[],text,timestamptz) from public,anon,authenticated;
grant execute on function public.commit_gemini_weekly_digest(uuid,date,jsonb,uuid,timestamptz,uuid[],text,timestamptz) to service_role;
