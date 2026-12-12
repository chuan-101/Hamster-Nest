import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../supabase/migrations/20261212063432_dashboard.sql', import.meta.url), 'utf8')
const owner = randomUUID()
const other = randomUUID()

test('T64 dashboard contract', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  const rows = async (query, ...args) => (await db.query(query, args)).rows
  const one = async (...args) => (await rows(...args))[0]
  const login = id => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub = '${id}'`)
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${owner}'), ('${other}');
    create function auth.uid() returns uuid language sql as $$select current_setting('request.jwt.claim.sub')::uuid$$;
    grant usage on schema auth to authenticated;
    grant usage on schema public to authenticated, service_role, anon;
  `)
  await db.exec(migration)
  await login(owner)
  const section = user => one("insert into dashboard_sections(user_id,name) values ($1,'A') returning id, version", user)
  const { id: a } = await section(owner)
  const { id: b } = await section(owner)
  const item = (parent = null, year = 2027, board = a, user = owner, id = randomUUID()) =>
    one("insert into dashboard_items(id,user_id,section_id,plan_year,parent_id,title) values ($1,$2,$3,$4,$5,'Test') returning *",
      id, user, board, year, parent)
  const log = (id,user = owner) => one("insert into dashboard_progress_logs(user_id,item_id,content) values ($1,$2,'step') returning id", user, id)
  const root = await item()
  const child = await item(root.id)

  await t.test('fixed IDs, same section/year, two item levels and no moves', async () => {
    await assert.rejects(item(null,2027,a,owner,root.id), { code: '23505' })
    await assert.rejects(item(child.id), { code: '23503' })
    await assert.rejects(item(root.id,2028), { code: '23503' })
    await assert.rejects(item(root.id,2027,b), { code: '23503' })
    const self = randomUUID()
    await assert.rejects(item(self,2027,a,owner,self), { code: '23503' })
    await assert.rejects(rows('update dashboard_items set plan_year=2028 where id=$1',child.id), { code: '23514' })
    await assert.rejects(rows('update dashboard_items set section_id=$1 where id=$2',b,child.id), { code: '23514' })
    await item(null,2028)
    await assert.rejects(rows('delete from dashboard_sections'), { code: '42501' })
  })

  await t.test('schedule is either empty, one day in the plan year or a closed month range', async () => {
    const schedule = (day,from,to) => rows('update dashboard_items set scheduled_on=$1,start_month=$2,end_month=$3 where id=$4',day,from,to,root.id)
    await schedule('2027-01-01',null,null)
    await schedule(null,2,2)
    await schedule(null,2,12)
    for (const args of [['2026-12-31',null,null],['2027-05-01',1,3],[null,3,2],[null,2,null],[null,null,1],[null,0,1],[null,2,13]]) {
      await assert.rejects(schedule(...args), { code: '23514' })
    }
  })

  await t.test('account boundaries, immutable log and limited service grants', async () => {
    await log(child.id)
    await log(child.id)
    await log(root.id)
    await assert.rejects(rows('update dashboard_progress_logs set content=\'oops\''), { code: '42501' })
    await assert.rejects(rows('delete from dashboard_progress_logs'), { code: '42501' })
    await login(other)
    for (const table of ['dashboard_sections','dashboard_items','dashboard_progress_logs']) {
      assert.deepEqual(await rows('select * from '+table), [])
      assert.equal((await one("select has_table_privilege('anon',$1,'SELECT') as ok",table)).ok,false)
    }
    await assert.rejects(section(owner), { code: '42501' })
    await assert.rejects(item(null,2027,a,other), { code: '23503' })
    await assert.rejects(log(root.id,other), { code: '23503' })
    await assert.rejects(log(root.id,owner), { code: '42501' })
    await db.exec('reset role; set role service_role')
    await assert.rejects(section(owner), { code: '42501' })
    await assert.rejects(rows('delete from dashboard_items'), { code: '42501' })
    await assert.rejects(log(root.id,other), { code: '23503' })
    await log(child.id)
    await login(owner)
  })

  await t.test('version checks, independent completion, stable time and persistent progress', async () => {
    const complete = version => one("update dashboard_items set status='completed', receipt='done' where id=$1 and version=$2 returning version, completed_at::text",child.id,version)
    const first = await complete(1)
    assert.equal(first.version,2)
    assert.ok(first.completed_at)
    assert.equal(await complete(1),undefined)
    assert.equal((await complete(2)).completed_at,first.completed_at)
    assert.equal((await one('select status from dashboard_items where id=$1',root.id)).status,'pending')
    const undone = await one("update dashboard_items set status='pending' where id=$1 returning completed_at,receipt",child.id)
    assert.deepEqual(undone,{ completed_at:null,receipt:null })
    assert.notEqual((await complete(4)).completed_at,first.completed_at)
    assert.equal((await rows('select * from dashboard_progress_logs')).length,4)
    await rows('update dashboard_sections set archived=true where id=$1',a)
    assert.equal((await rows('select * from dashboard_items')).length,3)
    await rows('delete from dashboard_items where id=$1',root.id)
    assert.deepEqual(await rows('select plan_year from dashboard_items'),[{ plan_year:2028 }])
    assert.deepEqual(await rows('select * from dashboard_progress_logs'),[])
  })
})
