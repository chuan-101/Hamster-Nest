import type { McpServer } from 'npm:@modelcontextprotocol/sdk@1.25.3/server/mcp.js'
import { z } from 'npm:zod@^4.1.13'
import { jsonResult, supabase, USER_ID } from '../_shared/mcp_common.ts'
import { validateArtwork } from './dashboard_svg.ts'

const uuid = z.uuid().transform((id) => id.toLowerCase())
const source = z.string().trim().min(1).max(48).describe('实际记录端，如 codex_cli、gemini')
const page = {
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(30),
}
const year = z.number().int().min(1).max(9999)
const status = z.enum(['pending', 'completed'])
const month = z.number().int().min(1).max(12).nullable().optional()
const title = z.string().trim().min(1).max(300)
const fields = {
  notes: z.string().max(50000).optional(),
  scheduled_on: z.iso.date().nullable().optional(),
  start_month: month,
  end_month: month,
  tentative: z.boolean().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  collectible: z.enum([
    'monitor',
    'books',
    'planet',
    'ticket',
    'book',
    'pad',
    'spark',
    'scroll',
    'floppy',
    'butterfly',
    'bookc',
    'hamster',
    'paw',
    'heart',
    'moon',
    'flower',
    'sprout',
    'coffee',
    'cake',
    'home',
    'gift',
    'camera',
    'image',
    'music',
    'film',
    'palette',
    'pen',
    'code',
    'cube',
    'robot',
    'plane',
    'pin',
    'compass',
    'mountain',
    'trophy',
    'flag',
  ]).nullable().optional(),
}
const target = { id: uuid, version: z.number().int().positive() }
const summary =
  'id,section_id,plan_year,parent_id,title,status,sort_order,scheduled_on,start_month,end_month,tentative,city,collectible,completed_at,version,source'
const details = summary + ',notes,receipt,updated_at'
const art = 'id,section_id,title,title_en,caption,kind,source,drawn_on,created_at'
const logs = 'id,item_id,content,entry_date,source,created_at'
const read = { readOnlyHint: true }
const list = (table: string, columns: string) => supabase.from(table).select(columns).eq('user_id', USER_ID)

type Result = { data: unknown; error: { message: string } | null }
function checked({ data, error }: Result) {
  if (error) throw Error(error.message)
  return data
}

async function paged(request: PromiseLike<Result>, offset: number, limit: number) {
  const rows = checked(await request) as unknown[]
  return jsonResult({ rows: rows.slice(0, limit), next_offset: rows.length > limit ? offset + limit : null })
}

// A timeout retry can read a matching submission, never upsert over a newer edit.
async function add(table: string, row: Record<string, unknown>, columns: string) {
  const res = await supabase.from(table).insert({ ...row, user_id: USER_ID }).select(columns).single()
  if (res.error?.code !== '23505') return jsonResult(checked(res))
  const existing = checked(await list(table, '*').eq('id', row.id).maybeSingle()) as
    | Record<string, unknown>
    | null
  if (
    !existing || !Object.entries(row).every(([key, value]) => value === undefined || existing[key] === value)
  ) {
    throw Error('ID 已使用或内容发生变化，请按原 ID 回读核对')
  }
  return jsonResult({ ...Object.fromEntries(columns.split(',').map((k) => [k, existing[k]])), replayed: true })
}

async function edit(id: string, version: number, patch: Record<string, unknown>) {
  if (!Object.values(patch).some((v) => v !== undefined)) throw Error('请提供要修改的字段')
  const item = checked(
    await supabase.from('dashboard_items').update(patch)
      .eq('user_id', USER_ID).eq('id', id).eq('version', version).select(details).maybeSingle(),
  )
  if (!item) throw Error('条目不存在或版本冲突，请先回读再决定是否修改')
  return jsonResult(item)
}

export function registerDashboard(server: McpServer) {
  server.registerTool('dashboard_sections', {
    description: '列出仪表盘板块，含空板块，默认隐藏归档板块。',
    annotations: read,
    inputSchema: { ...page, include_archived: z.boolean().default(false) },
  }, async ({ offset, limit, include_archived }) => {
    let q = list(
      'dashboard_sections',
      'id,name,icon,color,default_collectible,display_mode,notes,sort_order,archived,version',
    )
    if (!include_archived) q = q.eq('archived', false)
    return paged(q.order('sort_order').order('id').range(offset, offset + limit), offset, limit)
  })

  server.registerTool('dashboard_items', {
    description: '分页列出年度事项和细分项摘要，可筛板块、状态。roots_only=true 只看顶层。',
    annotations: read,
    inputSchema: {
      ...page,
      plan_year: year,
      section_id: uuid.optional(),
      status: status.optional(),
      roots_only: z.boolean().default(false),
    },
  }, async ({ plan_year, section_id, status, roots_only, offset, limit }) => {
    let q = list('dashboard_items', summary).eq('plan_year', plan_year)
    if (section_id) q = q.eq('section_id', section_id)
    if (status) q = q.eq('status', status)
    if (roots_only) q = q.is('parent_id', null)
    return paged(
      q.order('section_id').order('parent_id', { nullsFirst: true }).order('sort_order').order('id').range(
        offset,
        offset + limit,
      ),
      offset,
      limit,
    )
  })

  server.registerTool('dashboard_read', {
    description: '按 ID 读事项正文、回执、版本及分页的直接子项和进展日志。两个 offset 独立。',
    annotations: read,
    inputSchema: { id: uuid, child_offset: page.offset, log_offset: page.offset, limit: page.limit },
  }, async ({ id, child_offset, log_offset, limit }) => {
    const item = checked(await list('dashboard_items', details).eq('id', id).maybeSingle())
    if (!item) throw Error('未找到事项')
    const [children, progress] = await Promise.all([
      list('dashboard_items', summary).eq('parent_id', id).order('sort_order').order('id').range(
        child_offset,
        child_offset + limit,
      ),
      list('dashboard_progress_logs', logs).eq('item_id', id).order('entry_date', { ascending: false }).order(
        'created_at',
        { ascending: false },
      ).order('id').range(log_offset, log_offset + limit),
    ])
    const c = checked(children) as unknown[], p = checked(progress) as unknown[]
    return jsonResult({
      item,
      children: c.slice(0, limit),
      progress: p.slice(0, limit),
      next_child_offset: c.length > limit ? child_offset + limit : null,
      next_log_offset: p.length > limit ? log_offset + limit : null,
    })
  })

  server.registerTool('dashboard_add', {
    description: '在已有板块新建事项或细分项。id 为本次生成的固定 UUID。排期选同年单日、起止月份或留空。',
    inputSchema: {
      id: uuid,
      section_id: uuid,
      plan_year: year,
      parent_id: uuid.nullable().default(null),
      title,
      source,
      ...fields,
    },
  }, async (row) => add('dashboard_items', row, details))

  server.registerTool('dashboard_update', {
    description: '按当前版本修改事项。排期切换时旧字段传 null，不可移动板块、年度或父项。',
    inputSchema: { ...target, title: title.optional(), ...fields },
  }, async ({ id, version, ...patch }) => edit(id, version, patch))

  server.registerTool('dashboard_complete', {
    description:
      '按版本完成事项，可附回执。仅在串串确认清空回执后传 reopen_confirmed=true 取消完成，保留进展。',
    inputSchema: {
      ...target,
      receipt: z.string().max(2000).optional(),
      reopen_confirmed: z.boolean().default(false),
    },
  }, async ({ id, version, receipt, reopen_confirmed }) => {
    const desired = reopen_confirmed ? 'pending' : 'completed'
    const item = await list('dashboard_items', details).eq('id', id).maybeSingle<Record<string, unknown>>()
    if (item.error || !item.data) throw Error('读取事项失败或事项不存在')
    if (item.data.status === desired) {
      if (receipt !== undefined && item.data.receipt !== receipt) throw Error('状态已变更，请核对回执')
      return jsonResult({ ...item.data, unchanged: true })
    }
    return edit(id, version, { status: desired, receipt: receipt ?? null })
  })

  server.registerTool('dashboard_progress_add', {
    description: '为事项或细分项追加一条进展。固定 UUID 重试，同日允许多条。',
    inputSchema: {
      id: uuid,
      item_id: uuid,
      content: z.string().trim().min(1).max(20000),
      entry_date: z.iso.date().optional(),
      source,
    },
  }, async (row) => add('dashboard_progress_logs', row, logs))

  server.registerTool('dashboard_art_list', {
    description: '按绘制日期从新到旧列出图库元数据，不下发 SVG。可筛所属板块。',
    annotations: read,
    inputSchema: { ...page, section_id: uuid.optional() },
  }, async ({ offset, limit, section_id }) => {
    let q = list('dashboard_artworks', art)
    if (section_id) q = q.eq('section_id', section_id)
    return paged(
      q.order('drawn_on', { ascending: false }).order('created_at', { ascending: false }).order('id').range(
        offset,
        offset + limit,
      ),
      offset,
      limit,
    )
  })

  server.registerTool('dashboard_art_add', {
    description:
      '交一张 400×260 自包含静态 SVG（含 ASCII），上限 64 KiB。用基础图形、text 和绘图属性，禁脚本、外链和自定义 CSS。固定 UUID 重试。',
    inputSchema: {
      id: uuid,
      section_id: uuid.nullable().default(null),
      title: title.max(120),
      title_en: z.string().trim().min(1).max(180),
      caption: z.string().max(600).default(''),
      kind: z.enum(['svg', 'ascii']),
      drawn_on: z.iso.date().optional(),
      source,
      svg: z.string().min(1).max(65536),
    },
  }, async (row) => {
    validateArtwork(row.svg)
    return add('dashboard_artworks', row, art)
  })
}
