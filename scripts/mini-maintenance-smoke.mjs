// Deno with no --allow-net. Execute real handlers with local Auth/PostgREST fixtures.
import assert from 'node:assert/strict'
const owner = '11111111-1111-4111-8111-111111111111'
const root = 'https://maintenance.invalid'
Deno.env.set('SUPABASE_URL', root)
Deno.env.set('HAMSTER_OWNER_USER_ID', owner)
Deno.env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ edge_functions_20260715: 'sb_secret_test' }))
Deno.env.set('HAMSTER_MCP_KEY', 'local-only')
let handler
Object.defineProperty(Deno, 'serve', {value: fn => { handler = fn }})
const loaded = new Map()
const writes = []
globalThis.fetch = async (input, options) => {
  const uri = new URL(input.url ?? input)
  assert.equal(uri.origin, root)
  if (uri.pathname === '/auth/v1/user') return Response.json({id:owner})
  if ((options?.method ?? input.method) === 'GET') return Response.json([])
  writes.push(uri.pathname)
  return Response.json({code:'HN001', message:'internal fixture'}, {status:400})
}
async function call(endpoint, body) {
  if (!loaded.has(endpoint)) {
    handler = null
    await import(new URL(`../supabase/functions/${endpoint}/index.ts`, import.meta.url).href)
    assert.equal(typeof handler, 'function')
    loaded.set(endpoint,handler)
  }
  return loaded.get(endpoint)(new Request(root + '/' + endpoint, {
    method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json, text/event-stream',
      Authorization:'Bearer fixture', apikey:'fixture', 'x-hamster-mcp-key':'local-only'},
    body:JSON.stringify(body),
  }))
}
const send = {client_id:crypto.randomUUID(), session_id:crypto.randomUUID(), content:'fixture'}
for (const [endpoint, body, rpc] of [
  ['conversation-dispatch',send,'conversation_dispatch_prepare_durable'],
  ['conversation-dispatch',{...send,mode:'lounge',target_sender_keys:['gemini_cli']},'lounge_dispatch_prepare'],
  ['conversation-dispatch',{mode:'lounge', action:'retry', reply_id:owner},'lounge_retry_reply'],
  ['runtime-control',{action:'wake',target_role:'codex_cli_syzygy',client_id:owner},'runtime_control_prepare'],
]) {
  const response = await call(endpoint, body)
  const data = await response.json()
  assert.equal(response.status,423,JSON.stringify(data))
  assert.equal(data.code,'MINI_MAINTENANCE')
  assert.match(data.error,/维护/)
  assert.deepEqual(writes.splice(0),['/rest/v1/rpc/' + rpc])
  console.log(rpc,'ok')
}
for (const [endpoint, name, args, path] of [
  ['hamster-print-mcp','print_document',{title:'test',content:'fixture',confirmed:true},'syzygy_commands'],
  ['hamster-print-mcp','post_tweet',{text:'fixture',confirmed:true},'syzygy_commands'],
  ['hamster-life-mcp','music_search',{query:'fixture',requested_by:'gpt'},'music_search_requests'],
  ['hamster-mcp','cli_set_self_alarm',{current_task_id:owner,wake_at:'2026-12-27T23:00:00+08:00'},'rpc/cli_schedule_action_alarm'],
]) {
  const response = await call(endpoint,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
  const body = await response.text()
  const result = JSON.parse(body.match(/^data: (.+)$/m)?.[1] ?? body).result
  assert.equal(result?.isError,true,body.slice(0,200))
  assert.match(result.content[0].text,/维护/)
  assert.deepEqual(writes.splice(0),['/rest/v1/' + path])
  console.log(name,'ok')
}
