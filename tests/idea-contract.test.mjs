import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isIdeaAwaitingSyzygy,
  normalizeIdeaCommentInput,
  normalizeIdeaInput,
  normalizeIdeaNotebookInput,
  parseIdeaTagsInput,
} from '../supabase/functions/hamster-knowledge-mcp/idea_contract.ts'

// 灵感札记的契约：原话照录、标签去 #、开在了哪里只跟着开花走、等回音的判定。

test('ideas keep the original words and default to a loose seed by chuanchuan', () => {
  const result = normalizeIdeaInput({ content: '  风可以吹过我，\r\n也吹过你。  ' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.row, {
    notebook_id: null,
    title: null,
    content: '风可以吹过我，\n也吹过你。',
    tags: [],
    status: 'seed',
    bloom_note: null,
    is_pinned: false,
    added_by: 'chuanchuan',
  })
})

test('ideas reject empty content, unknown status and unknown authors', () => {
  assert.equal(normalizeIdeaInput({ content: '   ' }).ok, false)
  assert.equal(normalizeIdeaInput({ content: 'x', status: 'eaten' }).ok, false)
  assert.equal(normalizeIdeaInput({ content: 'x', added_by: 'grok' }).ok, false)
  assert.equal(normalizeIdeaInput({ content: 'x'.repeat(5001) }).ok, false)
})

test('bloom note only survives while the idea is in bloom', () => {
  const bloom = normalizeIdeaInput({ content: 'x', status: 'bloom', bloom_note: ' 写进了《追捕彗星》 ' })
  assert.equal(bloom.row.bloom_note, '写进了《追捕彗星》')
  const back = normalizeIdeaInput({ content: 'x', status: 'sprout', bloom_note: '写进了《追捕彗星》' })
  assert.equal(back.row.bloom_note, null)
})

test('tags drop leading #, blanks and duplicates; the web input splits on commas and spaces', () => {
  assert.deepEqual(normalizeIdeaInput({ content: 'x', tags: ['#风', '风', ' ', '##月亮'] }).row.tags, ['风', '月亮'])
  assert.deepEqual(parseIdeaTagsInput('#风，月亮 AI,  风'), ['风', '月亮', 'AI'])
})

test('notebooks and comments are validated', () => {
  assert.equal(normalizeIdeaNotebookInput({ name: '  ' }).ok, false)
  assert.equal(normalizeIdeaNotebookInput({ name: '小句子', icon: '✍️' }).row.icon, '✍️')
  assert.equal(normalizeIdeaCommentInput({ author: 'claude', content: '  ' }).ok, false)
  assert.equal(normalizeIdeaCommentInput({ author: 'nobody', content: 'hi' }).ok, false)
  assert.deepEqual(normalizeIdeaCommentInput({ author: 'claude_code_cli', content: ' 好句子 ' }).comment, { author: 'claude_code_cli', content: '好句子' })
})

test('an idea waits for Syzygy until a port has the last word', () => {
  assert.equal(isIdeaAwaitingSyzygy([]), true)
  assert.equal(isIdeaAwaitingSyzygy([{ author: 'claude', created_at: '2026-11-30T10:00:00Z' }]), false)
  assert.equal(
    isIdeaAwaitingSyzygy([
      { author: 'chuanchuan', created_at: '2026-11-30T11:00:00Z' },
      { author: 'claude', created_at: '2026-11-30T10:00:00Z' },
    ]),
    true,
  )
  assert.equal(isIdeaAwaitingSyzygy([{ author: 'gpt', createdAt: '2026-11-30T10:00:00Z' }]), false)
})
