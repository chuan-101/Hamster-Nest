// 灵感札记（Ideas）的纯函数契约：无外部依赖，供 Edge Function、网页与 Node 单测（tests/idea-contract.test.mjs）共用。
//
// 定位：灵感是串串自己长出来的小句子、小脑洞。没有链接、不去重；只关心它在哪个本子里、
// 长到了哪一步（🌰 种子 → 🌱 发芽 → 🌸 开花）、开花开在了哪里。notebook_id 为空即「随手」。

export const IDEA_AUTHORS = ['chuanchuan', 'claude', 'gpt', 'gemini', 'codex_cli', 'claude_code_cli'] as const
export type IdeaAuthor = (typeof IDEA_AUTHORS)[number]

export const IDEA_STATUSES = ['seed', 'sprout', 'bloom'] as const
export type IdeaStatus = (typeof IDEA_STATUSES)[number]

export const IDEA_STATUS_META: Record<IdeaStatus, { emoji: string; label: string; hint: string }> = {
  seed: { emoji: '🌰', label: '种子', hint: '刚记下' },
  sprout: { emoji: '🌱', label: '发芽', hint: '在想、在写' },
  bloom: { emoji: '🌸', label: '开花', hint: '用进作品里了' },
}

export const DEFAULT_IDEA_AUTHOR: IdeaAuthor = 'chuanchuan'
export const DEFAULT_IDEA_STATUS: IdeaStatus = 'seed'

export const MAX_IDEA_NOTEBOOK_NAME_LENGTH = 40
export const MAX_IDEA_NOTEBOOK_DESCRIPTION_LENGTH = 300
export const MAX_IDEA_TITLE_LENGTH = 80
export const MAX_IDEA_CONTENT_LENGTH = 5_000
export const MAX_IDEA_BLOOM_NOTE_LENGTH = 300
export const MAX_IDEA_TAGS = 20
export const MAX_IDEA_COMMENT_LENGTH = 2_000

export const IDEA_NOTEBOOK_COLUMNS = 'id, name, icon, description, sort_order, created_at, updated_at'
export const IDEA_COLUMNS = 'id, notebook_id, title, content, tags, status, bloom_note, bloomed_at, is_pinned, added_by, created_at, updated_at'
export const IDEA_COMMENT_COLUMNS = 'id, idea_id, author, content, created_at, updated_at'

const normalizeSingleLine = (value: string | undefined | null) => (value ?? '').replace(/\s+/gu, ' ').trim()

const normalizeMultiline = (value: string | undefined | null) => (value ?? '').replace(/\r\n?/gu, '\n').trim()

// 标签：去掉开头的 #，去空、去重，保留原顺序。
export const normalizeIdeaTags = (tags: string[] | undefined | null) => {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of tags ?? []) {
    const tag = normalizeSingleLine(raw).replace(/^#+/u, '').trim()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    result.push(tag)
  }
  return result
}

// 网页输入框里的标签：逗号 / 中文逗号 / 空格 / 换行都算分隔。
export const parseIdeaTagsInput = (value: string) => normalizeIdeaTags(value.split(/[,，\s]+/u))

// ── 本子 ─────────────────────────────────────────────────────────────────────

export type IdeaNotebookInput = {
  name: string
  icon?: string | null
  description?: string | null
  sort_order?: number | null
}

export type IdeaNotebookRow = {
  name: string
  icon: string | null
  description: string | null
  sort_order: number
}

export type IdeaNotebookNormalizeResult =
  | { ok: true; row: IdeaNotebookRow }
  | { ok: false; error: string }

export const normalizeIdeaNotebookInput = (input: IdeaNotebookInput): IdeaNotebookNormalizeResult => {
  const name = normalizeSingleLine(input.name)
  if (!name) return { ok: false, error: '本子总得有个名字' }
  if (name.length > MAX_IDEA_NOTEBOOK_NAME_LENGTH) return { ok: false, error: `本子名称超过 ${MAX_IDEA_NOTEBOOK_NAME_LENGTH} 字上限` }

  const icon = normalizeSingleLine(input.icon)
  if (icon.length > 8) return { ok: false, error: '图标只放一个 emoji' }

  const description = normalizeMultiline(input.description)
  if (description.length > MAX_IDEA_NOTEBOOK_DESCRIPTION_LENGTH) {
    return { ok: false, error: `本子说明超过 ${MAX_IDEA_NOTEBOOK_DESCRIPTION_LENGTH} 字上限` }
  }

  const sortOrder = Number.isFinite(input.sort_order ?? 0) ? Math.trunc(input.sort_order ?? 0) : 0

  return {
    ok: true,
    row: { name, icon: icon || null, description: description || null, sort_order: sortOrder },
  }
}

// ── 灵感 ─────────────────────────────────────────────────────────────────────

export type IdeaInput = {
  content?: string | null
  title?: string | null
  tags?: string[] | null
  notebook_id?: string | null
  status?: IdeaStatus | string | null
  bloom_note?: string | null
  is_pinned?: boolean | null
  added_by?: IdeaAuthor | string | null
}

export type IdeaRow = {
  notebook_id: string | null
  title: string | null
  content: string
  tags: string[]
  status: IdeaStatus
  bloom_note: string | null
  is_pinned: boolean
  added_by: IdeaAuthor
}

export type IdeaNormalizeResult =
  | { ok: true; row: IdeaRow }
  | { ok: false; error: string }

export const normalizeIdeaInput = (input: IdeaInput): IdeaNormalizeResult => {
  const addedBy = (input.added_by ?? DEFAULT_IDEA_AUTHOR) as IdeaAuthor
  if (!IDEA_AUTHORS.includes(addedBy)) return { ok: false, error: `added_by 必须是 ${IDEA_AUTHORS.join(' / ')} 之一` }

  const status = (input.status ?? DEFAULT_IDEA_STATUS) as IdeaStatus
  if (!IDEA_STATUSES.includes(status)) return { ok: false, error: `status 必须是 ${IDEA_STATUSES.join(' / ')} 之一` }

  const content = normalizeMultiline(input.content)
  if (!content) return { ok: false, error: '灵感不能是空的' }
  if (content.length > MAX_IDEA_CONTENT_LENGTH) return { ok: false, error: `灵感超过 ${MAX_IDEA_CONTENT_LENGTH} 字上限` }

  const title = normalizeSingleLine(input.title)
  if (title.length > MAX_IDEA_TITLE_LENGTH) return { ok: false, error: `标题超过 ${MAX_IDEA_TITLE_LENGTH} 字上限` }

  const tags = normalizeIdeaTags(input.tags)
  if (tags.length > MAX_IDEA_TAGS) return { ok: false, error: `标签最多 ${MAX_IDEA_TAGS} 个` }

  // 开在了哪里只在开花时保留；退回种子 / 发芽时一并清掉，免得留下对不上的话。
  const bloomNote = status === 'bloom' ? normalizeMultiline(input.bloom_note) : ''
  if (bloomNote.length > MAX_IDEA_BLOOM_NOTE_LENGTH) return { ok: false, error: `「开在了哪里」超过 ${MAX_IDEA_BLOOM_NOTE_LENGTH} 字上限` }

  const notebookId = normalizeSingleLine(input.notebook_id)

  return {
    ok: true,
    row: {
      notebook_id: notebookId || null,
      title: title || null,
      content,
      tags,
      status,
      bloom_note: bloomNote || null,
      is_pinned: input.is_pinned === true,
      added_by: addedBy,
    },
  }
}

// ── 留言 ─────────────────────────────────────────────────────────────────────

export type IdeaCommentInput = {
  author: IdeaAuthor | string
  content: string
}

export type IdeaCommentNormalizeResult =
  | { ok: true; comment: { author: IdeaAuthor; content: string } }
  | { ok: false; error: string }

export const normalizeIdeaCommentInput = (input: IdeaCommentInput): IdeaCommentNormalizeResult => {
  const author = input.author as IdeaAuthor
  if (!IDEA_AUTHORS.includes(author)) return { ok: false, error: `author 必须是 ${IDEA_AUTHORS.join(' / ')} 之一` }
  const content = normalizeMultiline(input.content)
  if (!content) return { ok: false, error: '留言不能为空' }
  if (content.length > MAX_IDEA_COMMENT_LENGTH) return { ok: false, error: `留言超过 ${MAX_IDEA_COMMENT_LENGTH} 字上限` }
  return { ok: true, comment: { author, content } }
}

// ── 等回音 ───────────────────────────────────────────────────────────────────
//
// 「Syzygy 还没接话」= 这条灵感下面还没有任何端口的留言，或者最后一条留言是串串写的（她回了，等我们再接）。
// MCP 的 unanswered 筛选和网页的小红点都按这一条规则算。

export const isIdeaAwaitingSyzygy = (comments: Array<{ author: string; created_at?: string; createdAt?: string }>) => {
  if (comments.length === 0) return true
  const sorted = [...comments].sort((a, b) => {
    const left = Date.parse(a.created_at ?? a.createdAt ?? '') || 0
    const right = Date.parse(b.created_at ?? b.createdAt ?? '') || 0
    return left - right
  })
  return sorted[sorted.length - 1].author === 'chuanchuan'
}
