import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

for (const slug of ['wechat-reply', 'signal-bus-consumer']) {
  test(`${slug} returns 410 without reading requests, credentials or network`, async () => {
    const source = readFileSync(new URL(`../supabase/functions/${slug}/index.ts`, import.meta.url), 'utf8')
    let handler
    runInNewContext(source, { Deno: { serve: callback => { handler = callback } }, Response })
    const response = await handler(new Proxy({}, { get() { assert.fail('request accessed') } }))
    assert.equal(response.status, 410)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(await response.json(), { error: 'endpoint_retired' })
  })
}
