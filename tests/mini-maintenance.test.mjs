import test from 'node:test'
import assert from 'node:assert/strict'
import { createConversationDispatchClient } from '../src/lib/conversation-dispatch-client.ts'
import { miniWriteError } from '../src/lib/mini-maintenance.ts'
import { isMiniRefusal, miniRefusal } from '../supabase/functions/_shared/mini_maintenance.ts'

test('PWA keeps the maintenance code and does not silently retry or switch route', async () => {
  let calls = 0
  const dispatch = createConversationDispatchClient({
    endpointUrl:'https://fixture.invalid/conversation-dispatch',
    publishableKey:'fixture', getAccessToken:async () => 'fixture',
    fetchImpl:async () => { calls++; return Response.json(miniRefusal,{status:423}) },
  })
  await assert.rejects(dispatch({
    sessionId:crypto.randomUUID(),clientId:crypto.randomUUID(),content:'fixture',
  }), error => error.status === 423 && error.code === 'MINI_MAINTENANCE' && error.message.includes('维护'))
  assert.equal(calls,1)
})

test('only the database maintenance code is a definitive refusal', () => {
  assert.equal(isMiniRefusal({code:'HN001'}),true)
  assert.match(miniWriteError({code:'HN001'},'unknown'),/维护/)
  for (const error of [null,new Error('offline'),{code:'42501'},{code:'23505'}]) {
    assert.equal(isMiniRefusal(error),false)
    assert.equal(miniWriteError(error,'unknown'),'unknown')
  }
})
