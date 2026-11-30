import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// 灵感札记：三张表的业主隔离、开花盖戳、删本子回到随手、留言不能挂到别人的灵感上。
const MIGRATIONS_DIR = new URL('../supabase/migrations/', import.meta.url)
const migrationFiles = (await readdir(MIGRATIONS_DIR)).filter((name) => /^\d+_idea_.*\.sql$/.test(name)).sort()
const migrations = await Promise.all(migrationFiles.map((name) => readFile(new URL(name, MIGRATIONS_DIR), 'utf8')))
const owner = '11111111-1111-4111-8111-111111111111'
const stranger = '22222222-2222-4222-8222-222222222222'

async function setup() {
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${owner}'), ('${stranger}');
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    grant usage on schema public to authenticated, service_role;
    create function public.set_updated_at() returns trigger language plpgsql as $$begin new.updated_at := now(); return new; end$$;
  `)
  for (const sql of migrations) await db.exec(sql)
  return db
}

const as = (db, userId) => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false)`)
const asMcp = (db) => db.exec(`reset role; set role service_role; select set_config('request.jwt.claim.sub', '', false)`)

test('idea migration exists', () => {
  assert.equal(migrationFiles.length, 1)
})

test('ideas: owner-only, three-stage status, bloom stamps and clears its time', async () => {
  const db = await setup()
  try {
    await as(db, owner)
    const idea = (await db.query(
      `insert into public.idea_notes (user_id, content) values ($1, '风可以吹过我，也吹过你') returning id, status, notebook_id, bloomed_at`,
      [owner],
    )).rows[0]
    assert.equal(idea.status, 'seed')
    assert.equal(idea.notebook_id, null)
    assert.equal(idea.bloomed_at, null)

    await db.query(`update public.idea_notes set status = 'bloom', bloom_note = '写进了《追捕彗星》' where id = $1`, [idea.id])
    assert.ok((await db.query('select bloomed_at from public.idea_notes where id = $1', [idea.id])).rows[0].bloomed_at)
    await db.query(`update public.idea_notes set status = 'sprout' where id = $1`, [idea.id])
    assert.equal((await db.query('select bloomed_at from public.idea_notes where id = $1', [idea.id])).rows[0].bloomed_at, null)

    await assert.rejects(db.query(`update public.idea_notes set status = 'eaten' where id = $1`, [idea.id]), /idea_notes_status_check/)
    await assert.rejects(db.query(`insert into public.idea_notes (user_id, content) values ($1, '   ')`, [owner]), /idea_notes_content_not_blank/)
    await assert.rejects(
      db.query(`insert into public.idea_notes (user_id, content, added_by) values ($1, 'x', 'grok')`, [owner]),
      /idea_notes_added_by_check/,
    )

    await as(db, stranger)
    assert.equal((await db.query('select * from public.idea_notes')).rows.length, 0)
    await assert.rejects(db.query(`insert into public.idea_notes (user_id, content) values ($1, '冒名灵感')`, [owner]), /row-level security/)
    assert.equal((await db.query("select has_table_privilege('anon', 'public.idea_notes', 'select') as allowed")).rows[0].allowed, false)
  } finally {
    await db.close()
  }
})

test('notebooks: deleting one sends its ideas back to loose; ideas cannot borrow a stranger notebook', async () => {
  const db = await setup()
  try {
    await as(db, owner)
    const notebook = (await db.query(`insert into public.idea_notebooks (user_id, name, icon) values ($1, '小句子', '✍️') returning id`, [owner])).rows[0]
    const idea = (await db.query(`insert into public.idea_notes (user_id, notebook_id, content) values ($1, $2, '月亮') returning id`, [owner, notebook.id])).rows[0]
    await db.query('delete from public.idea_notebooks where id = $1', [notebook.id])
    assert.equal((await db.query('select notebook_id from public.idea_notes where id = $1', [idea.id])).rows[0].notebook_id, null)

    await as(db, stranger)
    const foreign = (await db.query(`insert into public.idea_notebooks (user_id, name) values ($1, '别人的本子') returning id`, [stranger])).rows[0]
    // service_role 绕过 RLS，靠触发器守住业主一致。
    await asMcp(db)
    await assert.rejects(
      db.query(`insert into public.idea_notes (user_id, notebook_id, content) values ($1, $2, 'x')`, [owner, foreign.id]),
      /本子不属于同一业主/,
    )
  } finally {
    await db.close()
  }
})

test('comments: MCP ports can reply, comments follow their idea, and cannot hang on a stranger idea', async () => {
  const db = await setup()
  try {
    await as(db, owner)
    const idea = (await db.query(`insert into public.idea_notes (user_id, content) values ($1, '仓鼠的颊囊') returning id`, [owner])).rows[0]
    await db.query(`insert into public.idea_comments (user_id, idea_id, content) values ($1, $2, '主人看看')`, [owner, idea.id])

    await asMcp(db)
    await db.query(`insert into public.idea_comments (user_id, idea_id, author, content) values ($1, $2, 'claude_code_cli', '好句子')`, [owner, idea.id])
    await assert.rejects(
      db.query(`insert into public.idea_comments (user_id, idea_id, author, content) values ($1, $2, 'grok', 'x')`, [owner, idea.id]),
      /idea_comments_author_check/,
    )
    await assert.rejects(
      db.query(`insert into public.idea_comments (user_id, idea_id, content) values ($1, $2, '串门')`, [stranger, idea.id]),
      /灵感不属于同一业主/,
    )

    await as(db, owner)
    assert.equal((await db.query('select count(*)::int as n from public.idea_comments')).rows[0].n, 2)
    await db.query('delete from public.idea_notes where id = $1', [idea.id])
    assert.equal((await db.query('select count(*)::int as n from public.idea_comments')).rows[0].n, 0)

    await as(db, stranger)
    assert.equal((await db.query('select count(*)::int as n from public.idea_comments')).rows[0].n, 0)
  } finally {
    await db.close()
  }
})
