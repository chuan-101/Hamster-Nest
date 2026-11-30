import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Idea, IdeaComment, IdeaNotebook, IdeaStatus } from '../types'
import {
  createIdea,
  createIdeaComment,
  createIdeaNotebook,
  deleteIdea,
  deleteIdeaComment,
  deleteIdeaNotebook,
  listIdeaComments,
  listIdeaNotebooks,
  listIdeas,
  updateIdea,
  updateIdeaNotebook,
} from '../storage/supabaseSync'
import ConfirmDialog from '../components/ConfirmDialog'
import { getRecordSourceLabel } from '../constants/recordSources'
import {
  IDEA_STATUSES,
  IDEA_STATUS_META,
  MAX_IDEA_BLOOM_NOTE_LENGTH,
  MAX_IDEA_CONTENT_LENGTH,
  MAX_IDEA_NOTEBOOK_NAME_LENGTH,
  MAX_IDEA_TITLE_LENGTH,
  normalizeIdeaInput,
  normalizeIdeaNotebookInput,
  parseIdeaTagsInput,
} from '../../supabase/functions/hamster-knowledge-mcp/idea_contract'
import './IdeasPage.css'

// 灵感札记：串串的小句子、小脑洞。
// 打开就是一张便签：写一句、回车就存，先落在「随手」，有空再归进本子。
// 每条灵感从 🌰 种子 → 🌱 发芽 → 🌸 开花（用进作品里了，顺手记一句开在了哪里）。
// Syzygy 的批注直接挂在卡片下面；「翻一颗」随机翻出一条旧灵感，让它和现在的串串撞一下。

type NotebookFilter = 'all' | 'loose' | string
type StatusFilter = 'all' | IdeaStatus

type NotebookEditorState = {
  mode: 'create' | 'edit'
  notebookId?: string
  name: string
  icon: string
  description: string
}

type IdeaEditorState = {
  ideaId: string
  title: string
  content: string
  tags: string
  notebookId: string | null
  status: IdeaStatus
  bloomNote: string
}

type BloomPromptState = { idea: Idea; note: string }

type PendingDelete =
  | { kind: 'notebook'; notebook: IdeaNotebook }
  | { kind: 'idea'; idea: Idea }
  | { kind: 'comment'; comment: IdeaComment }

const DEFAULT_NOTEBOOK_ICON = '📒'
const SUGGESTED_NOTEBOOKS: Array<{ name: string; icon: string; description: string }> = [
  { name: '小句子', icon: '✍️', description: '突然冒出来的一句话' },
  { name: '脑洞', icon: '🌀', description: '故事、设定、如果……会怎样' },
  { name: '画面', icon: '🖼️', description: '想画下来、想拍下来的样子' },
  { name: '名字候选', icon: '🏷️', description: '给角色、仓鼠、作品留的名字' },
]
// 翻一颗优先翻一周以前的：刚写的还热着，不用翻。
const RESURFACE_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000

const getNotebookIcon = (notebook: IdeaNotebook | null | undefined) => notebook?.icon || DEFAULT_NOTEBOOK_ICON

const getAuthorLabel = (author: string) => (author === 'chuanchuan' ? '🐹 串串' : `🩵 Syzygy · ${getRecordSourceLabel(author)}`)

const pad = (value: number) => String(value).padStart(2, '0')

// 卡片上的时间：今天 / 昨天只写钟点，今年写月日，往年带年份。
const formatIdeaTime = (iso: string, now = new Date()) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const dayMs = 24 * 60 * 60 * 1000
  if (date.getTime() >= startOfToday) return `今天 ${clock}`
  if (date.getTime() >= startOfToday - dayMs) return `昨天 ${clock}`
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

const describeAge = (iso: string, now = Date.now()) => {
  const days = Math.floor((now - Date.parse(iso)) / (24 * 60 * 60 * 1000))
  if (!Number.isFinite(days) || days <= 0) return '今天记下的'
  if (days < 30) return `${days} 天前记下的`
  if (days < 365) return `${Math.floor(days / 30)} 个月前记下的`
  return `${Math.floor(days / 365)} 年前记下的`
}

const matchesKeyword = (idea: Idea, keyword: string) => {
  const needle = keyword.trim().toLowerCase()
  if (!needle) return true
  return (
    idea.content.toLowerCase().includes(needle) ||
    (idea.title ?? '').toLowerCase().includes(needle) ||
    (idea.bloomNote ?? '').toLowerCase().includes(needle) ||
    idea.tags.some((tag) => tag.toLowerCase().includes(needle.replace(/^#/u, '')))
  )
}

const IdeasPage = () => {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [notebooks, setNotebooks] = useState<IdeaNotebook[]>([])
  const [ideas, setIdeas] = useState<Idea[]>([])
  const [comments, setComments] = useState<IdeaComment[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [notebookEditor, setNotebookEditor] = useState<NotebookEditorState | null>(null)
  const [ideaEditor, setIdeaEditor] = useState<IdeaEditorState | null>(null)
  const [bloomPrompt, setBloomPrompt] = useState<BloomPromptState | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [replyOpen, setReplyOpen] = useState<string[]>([])
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [resurfaced, setResurfaced] = useState<Idea | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const captureRef = useRef<HTMLTextAreaElement | null>(null)

  const notebookParam = searchParams.get('nb')
  const notebookMap = useMemo(() => new Map(notebooks.map((notebook) => [notebook.id, notebook])), [notebooks])
  const notebookFilter: NotebookFilter =
    notebookParam === 'loose' ? 'loose' : notebookParam && notebookMap.has(notebookParam) ? notebookParam : 'all'
  const currentNotebook = notebookFilter !== 'all' && notebookFilter !== 'loose' ? notebookMap.get(notebookFilter) ?? null : null

  const setNotebookFilter = (next: NotebookFilter) => {
    setSearchParams(next === 'all' ? {} : { nb: next }, { replace: true })
  }

  const refresh = useCallback(async () => {
    try {
      const [nextNotebooks, nextIdeas, nextComments] = await Promise.all([listIdeaNotebooks(), listIdeas(), listIdeaComments()])
      setNotebooks(nextNotebooks)
      setIdeas(nextIdeas)
      setComments(nextComments)
      setError(null)
    } catch (loadError) {
      console.warn('加载灵感札记失败', loadError)
      setError('加载灵感札记失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // 提示条过几秒自己退场，不占地方。
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

  // 从「翻一颗」跳过来的卡片亮一下再熄。
  useEffect(() => {
    if (!highlightId) return
    const timer = window.setTimeout(() => setHighlightId(null), 2400)
    return () => window.clearTimeout(timer)
  }, [highlightId])

  const commentsByIdea = useMemo(() => {
    const groups = new Map<string, IdeaComment[]>()
    comments.forEach((comment) => {
      const list = groups.get(comment.ideaId) ?? []
      list.push(comment)
      groups.set(comment.ideaId, list)
    })
    return groups
  }, [comments])

  const countsByNotebook = useMemo(() => {
    const counts = new Map<string, number>()
    ideas.forEach((idea) => {
      const key = idea.notebookId ?? 'loose'
      counts.set(key, (counts.get(key) ?? 0) + 1)
    })
    return counts
  }, [ideas])

  const statusCounts = useMemo(() => {
    const counts: Record<IdeaStatus, number> = { seed: 0, sprout: 0, bloom: 0 }
    ideas.forEach((idea) => {
      counts[idea.status] += 1
    })
    return counts
  }, [ideas])

  const searching = keyword.trim().length > 0

  // 置顶的在前，其余按记下的时间倒序；搜索时跨本子。
  const visibleIdeas = useMemo(() => {
    const scoped = ideas.filter((idea) => {
      if (searching) return matchesKeyword(idea, keyword)
      if (notebookFilter === 'loose') return idea.notebookId === null
      if (notebookFilter !== 'all') return idea.notebookId === notebookFilter
      return true
    })
    return scoped
      .filter((idea) => statusFilter === 'all' || idea.status === statusFilter)
      .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || Date.parse(b.createdAt) - Date.parse(a.createdAt))
  }, [ideas, searching, keyword, notebookFilter, statusFilter])

  const notebookLabel = (notebookId: string | null) => {
    if (!notebookId) return '💭 随手'
    const notebook = notebookMap.get(notebookId)
    return notebook ? `${getNotebookIcon(notebook)} ${notebook.name}` : '💭 随手'
  }

  // ── 速记 ──────────────────────────────────────────────────────────────────

  const captureTarget = currentNotebook?.id ?? null

  const submitCapture = async (event?: FormEvent) => {
    event?.preventDefault()
    if (saving) return
    const normalized = normalizeIdeaInput({ content: draft, notebook_id: captureTarget })
    if (!normalized.ok) {
      setError(normalized.error)
      return
    }
    setSaving(true)
    try {
      const created = await createIdea({ notebookId: normalized.row.notebook_id, title: null, content: normalized.row.content, tags: [] })
      setIdeas((current) => [created, ...current])
      setDraft('')
      setError(null)
      setNotice(captureTarget ? `记进「${notebookLabel(captureTarget)}」了` : '记下了，先放在随手')
      captureRef.current?.focus()
    } catch (saveError) {
      console.warn('记灵感失败', saveError)
      setError('没记上，网络好了再按一次（字还在框里）')
    } finally {
      setSaving(false)
    }
  }

  // 电脑上回车就存、Shift+回车换行；手机上回车照常换行，点按钮存（小句子常常要分行）。
  const onCaptureKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    if (window.matchMedia?.('(pointer: coarse)').matches) return
    event.preventDefault()
    void submitCapture()
  }

  // ── 灵感操作 ──────────────────────────────────────────────────────────────

  const replaceIdea = (next: Idea) => {
    setIdeas((current) => current.map((idea) => (idea.id === next.id ? next : idea)))
  }

  const setStatus = async (idea: Idea, status: IdeaStatus, bloomNote?: string | null) => {
    if (saving) return
    setSaving(true)
    try {
      const next = await updateIdea(idea.id, {
        status,
        bloomNote: status === 'bloom' ? (bloomNote ?? idea.bloomNote) : null,
      })
      replaceIdea(next)
      setNotice(`${IDEA_STATUS_META[status].emoji} ${IDEA_STATUS_META[status].label}${status === 'bloom' ? '了！' : ''}`)
      setError(null)
    } catch (updateError) {
      console.warn('改状态失败', updateError)
      setError('改状态失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const onStatusClick = (idea: Idea, status: IdeaStatus) => {
    if (status === idea.status) return
    if (status === 'bloom') {
      setBloomPrompt({ idea, note: idea.bloomNote ?? '' })
      return
    }
    void setStatus(idea, status)
  }

  const confirmBloom = async (event: FormEvent) => {
    event.preventDefault()
    if (!bloomPrompt) return
    const note = bloomPrompt.note.trim()
    if (note.length > MAX_IDEA_BLOOM_NOTE_LENGTH) return
    const { idea } = bloomPrompt
    setBloomPrompt(null)
    await setStatus(idea, 'bloom', note || null)
  }

  const togglePin = async (idea: Idea) => {
    if (saving) return
    setSaving(true)
    try {
      replaceIdea(await updateIdea(idea.id, { isPinned: !idea.isPinned }))
      setError(null)
    } catch (pinError) {
      console.warn('置顶失败', pinError)
      setError('置顶失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const moveIdea = async (idea: Idea, notebookId: string | null) => {
    if (saving || notebookId === idea.notebookId) return
    setSaving(true)
    try {
      replaceIdea(await updateIdea(idea.id, { notebookId }))
      setNotice(`挪到「${notebookLabel(notebookId)}」`)
      setError(null)
    } catch (moveError) {
      console.warn('挪本子失败', moveError)
      setError('挪本子失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const openIdeaEditor = (idea: Idea) => {
    setEditorError(null)
    setIdeaEditor({
      ideaId: idea.id,
      title: idea.title ?? '',
      content: idea.content,
      tags: idea.tags.join(' '),
      notebookId: idea.notebookId,
      status: idea.status,
      bloomNote: idea.bloomNote ?? '',
    })
  }

  const saveIdeaEditor = async (event: FormEvent) => {
    event.preventDefault()
    if (!ideaEditor || saving) return
    const normalized = normalizeIdeaInput({
      content: ideaEditor.content,
      title: ideaEditor.title,
      tags: parseIdeaTagsInput(ideaEditor.tags),
      notebook_id: ideaEditor.notebookId,
      status: ideaEditor.status,
      bloom_note: ideaEditor.bloomNote,
    })
    if (!normalized.ok) {
      setEditorError(normalized.error)
      return
    }
    setSaving(true)
    try {
      const next = await updateIdea(ideaEditor.ideaId, {
        title: normalized.row.title,
        content: normalized.row.content,
        tags: normalized.row.tags,
        notebookId: normalized.row.notebook_id,
        status: normalized.row.status,
        bloomNote: normalized.row.bloom_note,
      })
      replaceIdea(next)
      setIdeaEditor(null)
      setNotice('改好了')
      setError(null)
    } catch (saveError) {
      console.warn('保存灵感失败', saveError)
      setEditorError(saveError instanceof Error ? saveError.message : '保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  // ── 本子 ──────────────────────────────────────────────────────────────────

  const openNotebookCreate = () => {
    setEditorError(null)
    setNotebookEditor({ mode: 'create', name: '', icon: '', description: '' })
  }

  const openNotebookEdit = (notebook: IdeaNotebook) => {
    setEditorError(null)
    setNotebookEditor({
      mode: 'edit',
      notebookId: notebook.id,
      name: notebook.name,
      icon: notebook.icon ?? '',
      description: notebook.description ?? '',
    })
  }

  const saveNotebook = async (event: FormEvent) => {
    event.preventDefault()
    if (!notebookEditor || saving) return
    const normalized = normalizeIdeaNotebookInput({
      name: notebookEditor.name,
      icon: notebookEditor.icon,
      description: notebookEditor.description,
    })
    if (!normalized.ok) {
      setEditorError(normalized.error)
      return
    }
    setSaving(true)
    try {
      const { name, icon, description } = normalized.row
      if (notebookEditor.mode === 'create') {
        const created = await createIdeaNotebook({ name, icon, description, sortOrder: notebooks.length })
        setNotebooks((current) => [...current, created])
        setNotebookFilter(created.id)
        setNotice(`本子「${name}」开好了`)
      } else if (notebookEditor.notebookId) {
        const updated = await updateIdeaNotebook(notebookEditor.notebookId, { name, icon, description })
        setNotebooks((current) => current.map((notebook) => (notebook.id === updated.id ? updated : notebook)))
        setNotice(`本子「${name}」改好了`)
      }
      setNotebookEditor(null)
      setError(null)
    } catch (saveError) {
      console.warn('保存本子失败', saveError)
      setEditorError(saveError instanceof Error ? saveError.message : '保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const createSuggestedNotebooks = async () => {
    if (saving) return
    setSaving(true)
    try {
      for (const [index, suggestion] of SUGGESTED_NOTEBOOKS.entries()) {
        await createIdeaNotebook({ ...suggestion, sortOrder: index })
      }
      setNotice('四本都开好了')
      setError(null)
      await refresh()
    } catch (createError) {
      console.warn('开本子失败', createError)
      setError('开本子失败，请稍后重试')
      await refresh()
    } finally {
      setSaving(false)
    }
  }

  // ── 留言 ──────────────────────────────────────────────────────────────────

  const toggleReply = (ideaId: string) => {
    setReplyOpen((current) => (current.includes(ideaId) ? current.filter((id) => id !== ideaId) : [...current, ideaId]))
  }

  const submitReply = async (event: FormEvent, ideaId: string) => {
    event.preventDefault()
    const content = (replyDrafts[ideaId] ?? '').trim()
    if (!content || saving) return
    setSaving(true)
    try {
      const created = await createIdeaComment(ideaId, content)
      setComments((current) => [...current, created])
      setReplyDrafts((current) => ({ ...current, [ideaId]: '' }))
      setReplyOpen((current) => current.filter((id) => id !== ideaId))
      setError(null)
    } catch (saveError) {
      console.warn('留言失败', saveError)
      setError('留言失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  // ── 删除 ──────────────────────────────────────────────────────────────────

  const confirmDelete = async () => {
    if (!pendingDelete || saving) return
    setSaving(true)
    try {
      if (pendingDelete.kind === 'notebook') {
        await deleteIdeaNotebook(pendingDelete.notebook.id)
        setNotice(`本子「${pendingDelete.notebook.name}」收起来了，里面的灵感回到随手`)
        if (notebookFilter === pendingDelete.notebook.id) setNotebookFilter('all')
        await refresh()
      } else if (pendingDelete.kind === 'idea') {
        await deleteIdea(pendingDelete.idea.id)
        const removedId = pendingDelete.idea.id
        setIdeas((current) => current.filter((idea) => idea.id !== removedId))
        setComments((current) => current.filter((comment) => comment.ideaId !== removedId))
        setNotice('这颗种子扔掉了')
      } else {
        await deleteIdeaComment(pendingDelete.comment.id)
        const removedId = pendingDelete.comment.id
        setComments((current) => current.filter((comment) => comment.id !== removedId))
      }
      setPendingDelete(null)
      setError(null)
    } catch (deleteError) {
      console.warn('删除失败', deleteError)
      setError('删除失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const deleteDialogProps = (() => {
    if (!pendingDelete) return { title: '', description: undefined as string | undefined, confirmLabel: '删除' }
    if (pendingDelete.kind === 'notebook') {
      const count = countsByNotebook.get(pendingDelete.notebook.id) ?? 0
      return {
        title: `收起本子「${pendingDelete.notebook.name}」？`,
        description: `里面的 ${count} 条灵感都会回到「随手」，一条都不会丢。`,
        confirmLabel: '收起本子',
      }
    }
    if (pendingDelete.kind === 'idea') {
      const text = pendingDelete.idea.content
      return {
        title: '扔掉这颗种子？',
        description: `「${text.slice(0, 40)}${text.length > 40 ? '…' : ''}」和它下面的留言会被彻底删除，无法恢复。`,
        confirmLabel: '彻底删除',
      }
    }
    const text = pendingDelete.comment.content
    return {
      title: '删除这条留言？',
      description: `「${text.slice(0, 40)}${text.length > 40 ? '…' : ''}」将被彻底删除，无法恢复。`,
      confirmLabel: '彻底删除',
    }
  })()

  // ── 翻一颗 ────────────────────────────────────────────────────────────────

  const resurface = () => {
    if (ideas.length === 0) return
    const now = Date.now()
    const old = ideas.filter((idea) => now - Date.parse(idea.createdAt) >= RESURFACE_MIN_AGE_MS)
    const pool = (old.length > 0 ? old : ideas).filter((idea) => idea.id !== resurfaced?.id)
    const source = pool.length > 0 ? pool : ideas
    setResurfaced(source[Math.floor(Math.random() * source.length)])
  }

  const goToResurfaced = () => {
    if (!resurfaced) return
    const target = resurfaced
    setResurfaced(null)
    setKeyword('')
    setStatusFilter('all')
    setNotebookFilter(target.notebookId ?? 'loose')
    setHighlightId(target.id)
    window.setTimeout(() => {
      document.getElementById(`idea-${target.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 80)
  }

  // ── 渲染 ──────────────────────────────────────────────────────────────────

  const renderNotebookSelect = (value: string | null, onChange: (next: string | null) => void, label?: string) => (
    <select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} aria-label={label}>
      <option value="">💭 随手</option>
      {notebooks.map((notebook) => (
        <option key={notebook.id} value={notebook.id}>
          {`${getNotebookIcon(notebook)} ${notebook.name}`}
        </option>
      ))}
    </select>
  )

  const renderIdea = (idea: Idea) => {
    const list = commentsByIdea.get(idea.id) ?? []
    const replying = replyOpen.includes(idea.id)
    const replyDraft = replyDrafts[idea.id] ?? ''
    const classes = ['idea-card', `idea-card--${idea.status}`]
    if (idea.isPinned) classes.push('idea-card--pinned')
    if (highlightId === idea.id) classes.push('idea-card--highlight')
    return (
      <article key={idea.id} id={`idea-${idea.id}`} className={classes.join(' ')}>
        <header className="idea-card__head">
          <span className="idea-card__time">{formatIdeaTime(idea.createdAt)}</span>
          {notebookFilter === 'all' || searching ? <span className="idea-chip">{notebookLabel(idea.notebookId)}</span> : null}
          {idea.addedBy !== 'chuanchuan' ? <span className="idea-chip idea-chip--soft">{getAuthorLabel(idea.addedBy)} 代记</span> : null}
          <button
            type="button"
            className={idea.isPinned ? 'idea-pin idea-pin--on' : 'idea-pin'}
            onClick={() => void togglePin(idea)}
            disabled={saving}
            aria-pressed={idea.isPinned}
            aria-label={idea.isPinned ? '取消置顶' : '置顶'}
            title={idea.isPinned ? '取消置顶' : '置顶'}
          >
            📌
          </button>
        </header>

        {idea.title ? <h3 className="idea-card__title">{idea.title}</h3> : null}
        <p className="idea-card__content">{idea.content}</p>

        {idea.status === 'bloom' && idea.bloomNote ? (
          <p className="idea-card__bloom">
            <span aria-hidden="true">🌸</span> 开在了：{idea.bloomNote}
          </p>
        ) : null}

        {idea.tags.length > 0 ? (
          <div className="idea-card__tags">
            {idea.tags.map((tag) => (
              <button key={tag} type="button" className="idea-tag" onClick={() => setKeyword(`#${tag}`)}>
                #{tag}
              </button>
            ))}
          </div>
        ) : null}

        <div className="idea-card__bar">
          <div className="idea-growth" role="group" aria-label="长到了哪一步">
            {IDEA_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                className={idea.status === status ? 'idea-growth__step selected' : 'idea-growth__step'}
                onClick={() => onStatusClick(idea, status)}
                disabled={saving}
                aria-pressed={idea.status === status}
                title={`${IDEA_STATUS_META[status].label}：${IDEA_STATUS_META[status].hint}`}
              >
                <span aria-hidden="true">{IDEA_STATUS_META[status].emoji}</span>
                <span className="idea-growth__label">{IDEA_STATUS_META[status].label}</span>
              </button>
            ))}
          </div>
          <div className="idea-card__actions">
            <label className="idea-move">
              <span>挪到</span>
              {renderNotebookSelect(idea.notebookId, (next) => void moveIdea(idea, next), '挪到哪个本子')}
            </label>
            <button type="button" className="idea-link-btn" onClick={() => toggleReply(idea.id)}>
              {replying ? '收起' : '回一句'}
            </button>
            <button type="button" className="idea-link-btn" onClick={() => openIdeaEditor(idea)} disabled={saving}>
              编辑
            </button>
            <button type="button" className="idea-link-btn idea-link-btn--danger" onClick={() => setPendingDelete({ kind: 'idea', idea })} disabled={saving}>
              扔掉
            </button>
          </div>
        </div>

        {list.length > 0 || replying ? (
          <section className="idea-notes" aria-label="批注">
            {list.map((comment) => {
              const mine = comment.author === 'chuanchuan'
              return (
                <div key={comment.id} className={mine ? 'idea-note idea-note--mine' : 'idea-note'}>
                  <div className="idea-note__head">
                    <span className="idea-note__author">{getAuthorLabel(comment.author)}</span>
                    <time dateTime={comment.createdAt}>{formatIdeaTime(comment.createdAt)}</time>
                    {mine ? (
                      <button type="button" className="idea-link-btn" onClick={() => setPendingDelete({ kind: 'comment', comment })} disabled={saving}>
                        删除
                      </button>
                    ) : null}
                  </div>
                  <p className="idea-note__content">{comment.content}</p>
                </div>
              )
            })}
            {replying ? (
              <form className="idea-reply" onSubmit={(event) => void submitReply(event, idea.id)}>
                <textarea
                  rows={2}
                  value={replyDraft}
                  onChange={(event) => setReplyDrafts((current) => ({ ...current, [idea.id]: event.target.value }))}
                  placeholder={list.length > 0 ? '回主人一句' : '补一句：当时在想什么、想往哪里长'}
                  autoFocus
                />
                <button type="submit" className="idea-btn idea-btn--accent" disabled={saving || !replyDraft.trim()}>
                  写下
                </button>
              </form>
            ) : null}
          </section>
        ) : null}
      </article>
    )
  }

  const emptyText = (() => {
    if (searching) return '没翻到。换个词试试？'
    if (statusFilter !== 'all') return `这里还没有${IDEA_STATUS_META[statusFilter].label}的灵感。`
    if (notebookFilter === 'loose') return '随手区是空的，都归位了。'
    if (currentNotebook) return '这本还是空的。在上面写一句，就会记进这本。'
    return '还没有灵感。想到什么，就在上面写一句。'
  })()

  return (
    <div className="ideas-page">
      <header className="ideas-header">
        <button type="button" className="ideas-header__btn ideas-header__btn--left" onClick={() => navigate('/')}>
          ← 返回
        </button>
        <div className="ideas-header__title">
          <p className="ideas-kicker">Idea Notes</p>
          <h1 className="ui-title">💡 灵感札记</h1>
        </div>
        <button
          type="button"
          className="ideas-header__btn ideas-header__btn--right"
          onClick={resurface}
          disabled={loading || ideas.length === 0}
          title="随机翻出一条旧灵感"
        >
          🌰 翻一颗
        </button>
      </header>

      <form className="idea-capture" onSubmit={(event) => void submitCapture(event)}>
        <div className="idea-capture__glow" aria-hidden="true" />
        <textarea
          ref={captureRef}
          className="idea-capture__input"
          rows={3}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onCaptureKeyDown}
          placeholder="脑子里刚冒出来的那一句，先写下来。"
          maxLength={MAX_IDEA_CONTENT_LENGTH}
          aria-label="记一条灵感"
        />
        <div className="idea-capture__foot">
          <span className="idea-capture__target">记到：{notebookLabel(captureTarget)}</span>
          <button type="submit" className="idea-btn idea-btn--accent" disabled={saving || !draft.trim()}>
            记下
          </button>
        </div>
      </form>

      {notice ? <p className="ideas-notice" role="status">{notice}</p> : null}
      {error ? <p className="ideas-error" role="alert">{error}</p> : null}

      {loading ? <p className="tips">加载中…</p> : (
        <>
          <nav className="idea-shelf" aria-label="本子">
            <button type="button" className={notebookFilter === 'all' ? 'idea-shelf__tab selected' : 'idea-shelf__tab'} onClick={() => setNotebookFilter('all')}>
              全部 <span className="idea-shelf__count">{ideas.length}</span>
            </button>
            <button type="button" className={notebookFilter === 'loose' ? 'idea-shelf__tab selected' : 'idea-shelf__tab'} onClick={() => setNotebookFilter('loose')}>
              💭 随手 <span className="idea-shelf__count">{countsByNotebook.get('loose') ?? 0}</span>
            </button>
            {notebooks.map((notebook) => (
              <button
                key={notebook.id}
                type="button"
                className={notebookFilter === notebook.id ? 'idea-shelf__tab selected' : 'idea-shelf__tab'}
                onClick={() => setNotebookFilter(notebook.id)}
              >
                {getNotebookIcon(notebook)} {notebook.name} <span className="idea-shelf__count">{countsByNotebook.get(notebook.id) ?? 0}</span>
              </button>
            ))}
            <button type="button" className="idea-shelf__tab idea-shelf__tab--add" onClick={openNotebookCreate} disabled={saving}>
              ＋ 新本子
            </button>
          </nav>

          {notebooks.length === 0 ? (
            <div className="idea-suggest">
              <p>还没有本子。要不要先开这四本？</p>
              <div className="idea-suggest__list">
                {SUGGESTED_NOTEBOOKS.map((suggestion) => (
                  <span key={suggestion.name} className="idea-chip">
                    {suggestion.icon} {suggestion.name}
                  </span>
                ))}
              </div>
              <button type="button" className="idea-btn" onClick={() => void createSuggestedNotebooks()} disabled={saving}>
                开这四本
              </button>
            </div>
          ) : null}

          {currentNotebook ? (
            <div className="idea-notebook-info">
              <p>{currentNotebook.description || '这本还没写说明。'}</p>
              <button type="button" className="idea-link-btn" onClick={() => openNotebookEdit(currentNotebook)}>
                整理这本
              </button>
            </div>
          ) : null}

          <section className="idea-toolbar" aria-label="搜索与筛选">
            <input
              type="search"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="翻找：一个词、#标签"
              autoComplete="off"
              enterKeyHint="search"
              aria-label="搜索灵感"
            />
            <div className="idea-filter" role="group" aria-label="按状态筛选">
              <button type="button" className={statusFilter === 'all' ? 'idea-filter__chip selected' : 'idea-filter__chip'} onClick={() => setStatusFilter('all')}>
                全部
              </button>
              {IDEA_STATUSES.map((status) => (
                <button
                  key={status}
                  type="button"
                  className={statusFilter === status ? 'idea-filter__chip selected' : 'idea-filter__chip'}
                  onClick={() => setStatusFilter(status)}
                >
                  {IDEA_STATUS_META[status].emoji} {statusCounts[status]}
                </button>
              ))}
            </div>
          </section>

          {visibleIdeas.length === 0 ? (
            <p className="ideas-empty">{emptyText}</p>
          ) : (
            <div className="idea-list">{visibleIdeas.map(renderIdea)}</div>
          )}
        </>
      )}

      {resurfaced ? (
        <div className="idea-overlay" role="dialog" aria-modal="true" aria-label="翻一颗" onClick={() => setResurfaced(null)}>
          <div className="idea-resurface" onClick={(event) => event.stopPropagation()}>
            <p className="idea-resurface__age">
              {IDEA_STATUS_META[resurfaced.status].emoji} {describeAge(resurfaced.createdAt)} · {notebookLabel(resurfaced.notebookId)}
            </p>
            {resurfaced.title ? <h2 className="idea-resurface__title">{resurfaced.title}</h2> : null}
            <p className="idea-resurface__content">{resurfaced.content}</p>
            {(commentsByIdea.get(resurfaced.id)?.length ?? 0) > 0 ? (
              <p className="idea-resurface__hint">下面有 {commentsByIdea.get(resurfaced.id)?.length} 条批注</p>
            ) : null}
            <div className="idea-resurface__actions">
              <button type="button" className="idea-btn" onClick={resurface}>
                再翻一颗
              </button>
              <button type="button" className="idea-btn idea-btn--accent" onClick={goToResurfaced}>
                去看看
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {bloomPrompt ? (
        <div className="idea-overlay" role="dialog" aria-modal="true" aria-label="开花">
          <form className="idea-editor" onSubmit={(event) => void confirmBloom(event)}>
            <h2>🌸 开在了哪里？</h2>
            <p className="idea-editor__quote">{bloomPrompt.idea.content}</p>
            <label>
              写一句它被用到了哪里（可空）
              <input
                type="text"
                value={bloomPrompt.note}
                onChange={(event) => setBloomPrompt({ ...bloomPrompt, note: event.target.value })}
                placeholder="比如：写进了《追捕彗星》第二章"
                maxLength={MAX_IDEA_BLOOM_NOTE_LENGTH}
                autoFocus
              />
            </label>
            <div className="idea-editor__actions">
              <button type="button" className="secondary" onClick={() => setBloomPrompt(null)}>
                取消
              </button>
              <button type="submit" className="primary">
                开花
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {ideaEditor ? (
        <div className="idea-overlay" role="dialog" aria-modal="true" aria-label="编辑灵感">
          <form className="idea-editor" onSubmit={(event) => void saveIdeaEditor(event)}>
            <h2>整理这条</h2>
            <label>
              灵感
              <textarea
                rows={5}
                value={ideaEditor.content}
                onChange={(event) => setIdeaEditor({ ...ideaEditor, content: event.target.value })}
                maxLength={MAX_IDEA_CONTENT_LENGTH}
              />
            </label>
            <label>
              标题（可空）
              <input
                type="text"
                value={ideaEditor.title}
                onChange={(event) => setIdeaEditor({ ...ideaEditor, title: event.target.value })}
                placeholder="大多数灵感不需要标题"
                maxLength={MAX_IDEA_TITLE_LENGTH}
              />
            </label>
            <div className="idea-editor__row">
              <label>
                标签（空格或逗号分隔）
                <input
                  type="text"
                  value={ideaEditor.tags}
                  onChange={(event) => setIdeaEditor({ ...ideaEditor, tags: event.target.value })}
                  placeholder="风 月亮"
                />
              </label>
              <label>
                放在
                {renderNotebookSelect(ideaEditor.notebookId, (next) => setIdeaEditor({ ...ideaEditor, notebookId: next }))}
              </label>
            </div>
            <label>
              长到了哪一步
              <select value={ideaEditor.status} onChange={(event) => setIdeaEditor({ ...ideaEditor, status: event.target.value as IdeaStatus })}>
                {IDEA_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {`${IDEA_STATUS_META[status].emoji} ${IDEA_STATUS_META[status].label}：${IDEA_STATUS_META[status].hint}`}
                  </option>
                ))}
              </select>
            </label>
            {ideaEditor.status === 'bloom' ? (
              <label>
                开在了哪里（可空）
                <input
                  type="text"
                  value={ideaEditor.bloomNote}
                  onChange={(event) => setIdeaEditor({ ...ideaEditor, bloomNote: event.target.value })}
                  placeholder="比如：写进了《追捕彗星》第二章"
                  maxLength={MAX_IDEA_BLOOM_NOTE_LENGTH}
                />
              </label>
            ) : null}
            {editorError ? <p className="idea-editor__error">{editorError}</p> : null}
            <div className="idea-editor__actions">
              <button type="button" className="secondary" onClick={() => setIdeaEditor(null)} disabled={saving}>
                取消
              </button>
              <button type="submit" className="primary" disabled={saving}>
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {notebookEditor ? (
        <div className="idea-overlay" role="dialog" aria-modal="true" aria-label="本子">
          <form className="idea-editor" onSubmit={(event) => void saveNotebook(event)}>
            <h2>{notebookEditor.mode === 'create' ? '开一本新本子' : '整理这本'}</h2>
            <div className="idea-editor__row idea-editor__row--icon">
              <label>
                图标
                <input
                  type="text"
                  value={notebookEditor.icon}
                  onChange={(event) => setNotebookEditor({ ...notebookEditor, icon: event.target.value })}
                  placeholder={DEFAULT_NOTEBOOK_ICON}
                  maxLength={8}
                />
              </label>
              <label>
                名字
                <input
                  type="text"
                  value={notebookEditor.name}
                  onChange={(event) => setNotebookEditor({ ...notebookEditor, name: event.target.value })}
                  placeholder="比如「小句子」「追捕彗星」"
                  maxLength={MAX_IDEA_NOTEBOOK_NAME_LENGTH}
                  required
                  autoFocus
                />
              </label>
            </div>
            <label>
              说明（可空）
              <input
                type="text"
                value={notebookEditor.description}
                onChange={(event) => setNotebookEditor({ ...notebookEditor, description: event.target.value })}
                placeholder="这本放什么"
              />
            </label>
            {editorError ? <p className="idea-editor__error">{editorError}</p> : null}
            <div className="idea-editor__actions">
              {notebookEditor.mode === 'edit' && notebookEditor.notebookId ? (
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    const notebook = notebookMap.get(notebookEditor.notebookId as string)
                    if (notebook) {
                      setNotebookEditor(null)
                      setPendingDelete({ kind: 'notebook', notebook })
                    }
                  }}
                  disabled={saving}
                >
                  收起本子
                </button>
              ) : null}
              <button type="button" className="secondary" onClick={() => setNotebookEditor(null)} disabled={saving}>
                取消
              </button>
              <button type="submit" className="primary" disabled={saving}>
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={deleteDialogProps.title}
        description={deleteDialogProps.description}
        confirmLabel={deleteDialogProps.confirmLabel}
        confirmDisabled={saving}
        cancelDisabled={saving}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  )
}

export default IdeasPage
