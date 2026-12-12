// deno test --no-lock --node-modules-dir=none --allow-env --allow-read=supabase/functions tests/dashboard-edge.deno.ts
import assert from 'node:assert/strict'
import { validateArtwork } from '../supabase/functions/hamster-mcp/dashboard_svg.ts'

const svg = (inside: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260">' + inside + '</svg>'
Deno.test('static SVG profile rejects active, external and oversized art', () => {
  validateArtwork(svg('<rect width="400" height="260" fill="#111"/><text x="4" y="20">&amp; 安</text>'))
  for (
    const body of [
      '<script/>',
      '<foreignObject/>',
      '<path onload="x"/>',
      '<image href="https://example.org"/>',
      '<path fill="url(https://example.org)"/>',
      '<style>@import "x";</style>',
      '<g style="background: red"/>',
      '<path xlink:href="#abc"/>',
      '<path xmlns="a"/>',
      '<path/><svg/>',
      '<path>',
      '<text>' + '图'.repeat(22000) + '</text>',
    ]
  ) {
    assert.throws(() => validateArtwork(svg(body)))
  }
  assert.throws(() => validateArtwork('<?xml-stylesheet href="evil"?>' + svg('')))
  assert.throws(() => validateArtwork(svg('').replace('400', '200')))
})

Deno.test('real MCP transport with mock auth and PostgREST, no network', async () => {
  const owner = '11111111-1111-4111-8111-111111111111'
  const id = '22222222-2222-4222-8222-222222222222'
  const section = '33333333-3333-4333-8333-333333333333'
  Deno.env.set('HAMSTER_OWNER_USER_ID', owner)
  Deno.env.set('SUPABASE_URL', 'https://local.invalid')
  Deno.env.set('SUPABASE_SECRET_KEYS', '{"edge_functions_20260715":"sb_secret_local"}')
  Deno.env.set('HAMSTER_MCP_KEY', 'fixture')
  const previous = globalThis.fetch
  const original = Deno.serve
  let handler!: (r: Request) => Promise<Response>
  Object.defineProperty(Deno, 'serve', {
    value: (fn: typeof handler) => {
      handler = fn
    },
    configurable: true,
  })
  const calls: string[] = []
  const row = {
    id,
    section_id: section,
    user_id: owner,
    plan_year: 2027,
    parent_id: null,
    title: 'test',
    version: 1,
    source: 'codex_cli',
    status: 'pending',
  }
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname === '/auth/v1/user') return Response.json({ id })
    const method = init?.method ?? 'GET'
    calls.push(method + ' ' + u.pathname)
    if (method === 'POST') {
      const input = JSON.parse(String(init?.body))
      assert.equal(input.user_id, owner)
      if (u.pathname.endsWith('artworks')) return Response.json({ id, title: input.title })
      return Response.json({ code: '23505', message: 'duplicate' }, { status: 409 })
    }
    assert.equal(u.searchParams.get('user_id'), 'eq.' + owner)
    if (method === 'PATCH') {
      assert.equal(u.searchParams.get('version'), 'eq.1')
      return Response.json([])
    }
    return Response.json(u.searchParams.get('id') ? [row] : [])
  }
  try {
    await import(new URL('../supabase/functions/hamster-mcp/index.ts', import.meta.url).href)
    const send = (method: string, params: unknown, auth = true) =>
      handler(
        new Request('https://local.invalid/hamster-mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...(auth ? { 'x-hamster-mcp-key': 'fixture' } : { authorization: 'Bearer other', apikey: 'fake' }),
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
      )
    const invoke = async (method: string, params: unknown) => {
      const response = await send(method, params)
      const body = await response.text()
      const result = JSON.parse(body.match(/^data: (.+)$/m)?.[1] ?? body)
      assert.ok(result.result, body.slice(0, 250))
      return result.result
    }
    const call = (name: string, args: unknown) =>
      invoke('tools/call', { name: 'dashboard_' + name, arguments: args })
    assert.equal((await send('tools/list', {}, false)).status, 401)
    const { tools } = await invoke('tools/list', {})
    assert.equal(tools.filter((t: { name: string }) => t.name.startsWith('dashboard_')).length, 9)
    assert.equal(tools.length, 29)
    const names = new Set(tools.map((t: { name: string }) => t.name))
    for (const name of [
      'read_todos', 'add_todo', 'complete_todo',
      'list_event_threads', 'read_event_thread', 'add_event_thread',
      'update_event_thread', 'add_event_entry', 'update_event_entry',
    ]) {
      assert.equal(names.has(name), false, name)
    }
    const before = calls.length
    const retired = await send('tools/call', { name: 'read_todos', arguments: {} })
    assert.match(await retired.text(), /not found|unknown tool|not registered/i)
    assert.equal(calls.length, before)
    for (
      const [key, args] of Object.entries({
        sections: {},
        items: { plan_year: 2027 },
        read: { id },
        art_list: {},
      })
    ) {
      const result = await call(key, args)
      assert.ok(!result.isError, JSON.stringify(result))
    }
    const add = { id, section_id: section, plan_year: 2027, title: 'test', source: 'codex_cli' }
    const retry = await call('add', add)
    assert.equal(JSON.parse(retry.content[0].text).replayed, true)
    assert.equal((await call('add', { ...add, title: 'different' })).isError, true)
    assert.equal((await call('update', { id, version: 1, title: 'v2' })).isError, true)
    assert.equal((await call('complete', { id, version: 1 })).isError, true)
    assert.equal(calls.filter((c) => c.startsWith('PATCH')).length, 2)
    const submission = { id, title: '灯', title_en: 'Light', source: 'codex_cli', kind: 'svg' }
    const n = calls.length
    assert.equal((await call('art_add', { ...submission, svg: svg('<script/>') })).isError, true)
    assert.equal(calls.length, n)
    const result = await call('art_add', { ...submission, svg: svg('<circle r="5"/>') })
    assert.equal(JSON.parse(result.content[0].text).id, id)
  } finally {
    const { supabase } = await import(
      new URL('../supabase/functions/_shared/mcp_common.ts', import.meta.url).href
    )
    await supabase.auth.stopAutoRefresh()
    globalThis.fetch = previous
    Object.defineProperty(Deno, 'serve', { value: original })
  }
})
