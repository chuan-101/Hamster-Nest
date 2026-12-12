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
  await db.exec(await readFile(new URL('../supabase/migrations/20261212100506_dashboard_gallery_actions.sql', import.meta.url),'utf8'))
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
    const remove = async (preview = null) => (await one(
      'select dashboard_delete_item($1,$2) as impact', root.id, preview
    )).impact
    await assert.rejects(rows('delete from dashboard_items where id=$1',root.id),{code:'42501'})
    const impact = await remove()
    assert.equal(impact.children,1)
    assert.equal(impact.logs,4)
    await login(other)
    await assert.rejects(remove(impact),{code:'P0002'})
    await login(owner)
    await rows("update dashboard_items set notes='edited' where id=$1",child.id)
    await assert.rejects(remove(impact),{code:'40001'})
    const revised = await remove()
    await log(child.id)
    await assert.rejects(remove(revised),{code:'40001'})
    assert.equal((await remove(await remove())).deleted,true)
    assert.deepEqual(await rows('select plan_year from dashboard_items'),[{ plan_year:2028 }])
    assert.deepEqual(await rows('select * from dashboard_progress_logs'),[])
  })

  await t.test('whole-group order, stale/duplicate/partial requests and cross-owner isolation', async () => {
    const c = (await section(owner)).id
    const sections = [{id:c,version:1},{id:b,version:1}]
    const reorder = async (group, board = null, year = null, parent = null) =>
      (await one('select dashboard_reorder($1,$2,$3,$4) as n',JSON.stringify(group),board,year,parent)).n
    assert.equal(await reorder(sections),2)
    await assert.rejects(reorder(sections),{code:'40001'})
    const group = [await item(null,2027,c),await item(null,2027,c)].map(({id,version})=>({id,version}))
    const sub = await item(group[0].id,2027,c)
    await assert.rejects(reorder(group.slice(0,1),c,2027),{code:'40001'})
    await assert.rejects(reorder([...group,group[0]],c,2027),{code:'40001'})
    assert.equal(await reorder(group.reverse(),c,2027),2)
    assert.equal(await reorder([{id:sub.id,version:1}],c,2027,sub.parent_id),1)
    assert.deepEqual(await rows('select id,version from dashboard_items where section_id=$1 and parent_id is null order by sort_order',c),
      group.map(({id})=>({id,version:2})))
    await login(other)
    await assert.rejects(reorder(group,c,2027),{code:'40001'})
    await login(owner)
  })

  await t.test('only MCP inserts art, only owner can assign their art and stale versions fail', async () => {
    const add = (user,svg='<svg/>') => one("insert into dashboard_artworks(user_id,section_id,title,title_en,kind,source,svg) values ($1,$2,'灯','Light','svg','cli',$3) returning id",user,b,svg)
    await assert.rejects(add(owner),{code:'42501'})
    await db.exec('reset role; set role service_role')
    await assert.rejects(add(other),{code:'23503'})
    await assert.rejects(add(owner,'x'.repeat(65537)),{code:'23514'})
    const art = await add(owner)
    const assign = (user,slot) => one('insert into dashboard_art_slots(user_id,slot,artwork_id) values ($1,$2,$3) returning version',user,slot,art.id)
    await login(other)
    assert.deepEqual(await rows('select id from dashboard_artworks'),[])
    await assert.rejects(assign(other,'month'),{code:'23503'})
    await login(owner)
    await assert.rejects(assign(owner,'bad'),{code:'23514'})
    assert.equal((await assign(owner,'month')).version,1)
    await assert.rejects(assign(owner,'month'),{code:'23505'})
    const reset = () => rows('update dashboard_art_slots set artwork_id=null where version=1 returning version')
    assert.deepEqual(await reset(),[{version:2}])
    assert.deepEqual(await reset(),[])
    await assert.rejects(rows("update dashboard_sections set icon='🐹'"),{code:'23514'})
  })
})
