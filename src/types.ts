export type ChatSession = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  isArchived: boolean
  archivedAt: string | null
  overrideModel?: string | null
  overrideReasoning?: boolean | null
}

export type ChatToolCallStatus = {
  name: string
  status: 'running' | 'done' | 'error'
}

export type ChatMessage = {
  id: string
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  clientId: string
  clientCreatedAt: string | null
  meta?: {
    provider?: string
    model?: string
    streaming?: boolean
    reasoning?: string
    reasoning_text?: string
    reasoning_type?: 'reasoning' | 'thinking'
    toolCalls?: ChatToolCallStatus[]
    params?: {
      temperature?: number
      top_p?: number
      max_tokens?: number
    }
  }
  pending?: boolean
}

export type UserSettings = {
  userId: string
  enabledModels: string[]
  defaultModel: string
  compressionEnabled: boolean
  compressionTriggerRatio: number
  compressionKeepRecentMessages: number
  summarizerModel: string | null
  memoryExtractModel: string | null
  memoryMergeEnabled: boolean
  memoryAutoExtractEnabled: boolean
  temperature: number
  topP: number
  maxTokens: number
  systemPrompt: string
  snackSystemOverlay: string
  syzygyPostSystemPrompt: string
  syzygyReplySystemPrompt: string
  letterReplySystemPrompt: string
  chatReasoningEnabled: boolean
  rpReasoningEnabled: boolean
  chatHighThinkingEnabled: boolean
  rpHighThinkingEnabled: boolean
  bubbleChatModel: string | null
  bubbleChatSystemPrompt: string
  bubbleChatMaxTokens: number
  bubbleChatTemperature: number
  loungeScenePrompt: string
  updatedAt: string
}

export type ExtractMessageInput = {
  role: 'user' | 'assistant' | 'system'
  content: string
}

export type SnackPost = {
  id: string
  userId: string
  content: string
  createdAt: string
  updatedAt: string
  isDeleted: boolean
}

export type SnackReply = {
  id: string
  userId: string
  postId: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  isDeleted: boolean
  meta?: {
    provider?: string
    model?: string
    reasoning_text?: string
  }
}


export type SyzygyPost = {
  id: string
  userId: string
  content: string
  createdAt: string
  updatedAt: string
  isDeleted: boolean
  modelId?: string | null
}

export type SyzygyReply = {
  id: string
  userId: string
  postId: string
  authorRole: 'user' | 'ai'
  content: string
  createdAt: string
  isDeleted: boolean
  modelId?: string | null
}

export type MemoryStatus = 'confirmed' | 'pending'

export type MemoryEntry = {
  id: string
  userId: string
  content: string
  source: string
  status: MemoryStatus
  createdAt: string
  updatedAt: string
  isDeleted: boolean
}

export type CheckinEntry = {
  id: string
  userId: string
  checkinDate: string
  createdAt: string
}

export type RpSession = {
  id: string
  userId: string
  title: string
  tileColor: string | null
  createdAt: string
  updatedAt: string | null
  isArchived: boolean
  archivedAt: string | null
  playerDisplayName: string | null
  playerAvatarUrl: string | null
  worldbookText: string | null
  rpContextTokenLimit: number | null
  rpKeepRecentMessages: number | null
  settings: Record<string, unknown>
}

export type RpMessage = {
  id: string
  sessionId: string
  userId: string
  role: string
  content: string
  createdAt: string
  clientId: string | null
  clientCreatedAt: string | null
  meta?: Record<string, unknown>
}

export type RpNpcCard = {
  id: string
  sessionId: string
  userId: string
  displayName: string
  systemPrompt: string
  modelConfig: Record<string, unknown>
  apiConfig: Record<string, unknown>
  enabled: boolean
  createdAt: string
  updatedAt: string | null
}

export type ForumAuthorType = 'user' | 'ai'

export type ForumThread = {
  id: string
  userId: string
  title: string
  content: string
  authorType: ForumAuthorType
  authorSlot: number | null
  authorName: string | null
  createdAt: string
  updatedAt: string
}

export type ForumReply = {
  id: string
  threadId: string
  userId: string
  content: string
  authorType: ForumAuthorType
  authorSlot: number | null
  authorName: string | null
  parentId: string | null
  depth?: number
  sortPath?: string
  replyToType: 'thread' | 'reply' | null
  replyToReplyId: string | null
  replyToAuthorName: string | null
  createdAt: string
}

export type ForumAiProfile = {
  id: string
  userId: string
  slotIndex: number
  enabled: boolean
  displayName: string
  systemPrompt: string
  model: string
  temperature: number
  topP: number
  contextTokenLimit: number
  apiBaseUrl: string
  createdAt: string
  updatedAt: string
}

export type LetterTriggerType = 'manual' | 'scheduled' | 'event'

export type LetterEntry = {
  id: string
  userId: string
  model: string
  content: string
  triggerType: LetterTriggerType
  triggerReason: string | null
  createdAt: string
  isRead: boolean
  conversationId: string | null
  module: string | null
  metadata: Record<string, unknown> | null
}

export type ChatTimelineMessageItem = {
  type: 'message'
  id: string
  sortTime: string
  message: ChatMessage
}

export type ChatTimelineLetterItem = {
  type: 'letter'
  id: string
  sortTime: string
  letter: LetterEntry
}

export type ChatTimelineItem = ChatTimelineMessageItem | ChatTimelineLetterItem

export type RpStoryGroup = {
  id: string
  userId: string
  name: string
  createdAt: string
  updatedAt: string | null
}

export type AgentCouncilSpeaker =
  | 'claude'
  | 'gpt'
  | 'gemini'
  | 'chuanchuan'
  | 'codex_cli'
  | 'claude_code_cli'

export type AgentCouncilEntryType = 'proposal' | 'review' | 'decision' | 'report'

export type AgentCouncilProposalStatus =
  | 'open'
  | 'approved'
  | 'rejected'
  | 'deferred'
  | 'plan_generated'
  | 'done'
  | 'failed'

export type AgentCouncilVote = 'support' | 'neutral' | 'against'

// 分类值域由 MCP 工具层维护（DB 无 CHECK）；前端把 category 当普通字符串容忍未知值，仅用于展示与筛选。
export type AgentCouncilCategory =
  | 'app'
  | 'memory'
  | 'infra'
  | 'ritual'
  | 'reading'
  | 'game'
  | 'council'
  | 'other'

export type AgentCouncilExecutor = 'codex_cli' | 'claude_code_cli' | 'client' | 'chuanchuan'

// 分类槽位（council_categories 表）：key 恒定 8 个，label 可改名。
export type CouncilCategorySlot = {
  key: string
  label: string
  sortOrder: number
}

export type AgentCouncilReportResult = 'succeeded' | 'partial' | 'failed'

export type AgentCouncilMetadata = {
  risk_level?: string
  target_module?: string
  result?: AgentCouncilReportResult
  artifacts?: string[]
  follow_ups?: string[]
  executor?: string
  [key: string]: unknown
}

export type AgentCouncilMessage = {
  id: string
  speaker: AgentCouncilSpeaker
  topic: string
  message: string
  createdAt: string
  updatedAt: string | null
  parentId: string | null
  entryType: AgentCouncilEntryType | null
  proposalStatus: AgentCouncilProposalStatus | null
  vote: AgentCouncilVote | null
  category: string | null
  executor: AgentCouncilExecutor | null
  metadata: AgentCouncilMetadata
}

export type RpSessionGroup = {
  id: string
  sessionId: string
  storyGroupId: string
  createdAt: string
}

export type BubbleSession = {
  id: string
  userId: string
  sessionDate: string
  createdAt: string
  updatedAt: string
}

export type MemoSource =
  | 'user'
  | 'ai'
  | 'claude'
  | 'gpt'
  | 'gemini'
  | 'wechat'
  | 'codex_cli'
  | 'claude_code_cli'
  | 'api'

export type MemoTag = {
  id: string
  userId: string
  name: string
  createdAt: string
}

export type MemoEntry = {
  id: string
  userId: string
  content: string
  source: MemoSource
  isPinned: boolean
  createdAt: string
  updatedAt: string
  tagIds: string[]
}

export type EventThreadStatus = 'active' | 'closed'

// 事件集（纪事本末体）：大类 = 一件正在进行的事；条目 = 大类下按日期排列的事件行。
export type EventThread = {
  id: string
  userId: string
  title: string
  currentStatus: string
  status: EventThreadStatus
  emojiGroup: string | null
  startedOn: string
  endedOn: string | null
  createdAt: string
  updatedAt: string
}

export type EventEntry = {
  id: string
  userId: string
  threadId: string
  entryDate: string
  content: string
  source: string
  createdAt: string
  updatedAt: string
}

export type DiaryVisibility = 'private' | 'shared'
export type DiaryActivityType = 'free_activity' | 'daily_note'

// Syzygy 日记本：Syzygy 写给自己的账，全体 Syzygy 共写一本，每页带端口署名 author。
// private 页前端不拉取正文：title / mood / content 为 null——存在可见，内容归 Syzygy 自己。
export type DiaryEntry = {
  id: string
  userId: string
  author: string
  entryDate: string
  title: string | null
  content: string | null
  mood: string | null
  activityType: DiaryActivityType
  visibility: DiaryVisibility
  sharedAt: string | null
  createdAt: string
  updatedAt: string
}

export type DiaryVisibilityCounts = {
  privateCount: number
  sharedCount: number
}

// 暗号：每个写入端口一把锁，前端只拿得到提示与是否已解开；核对走 diary_check_lock RPC，
// 对上一次服务端就记住（diary_unlocks），端口换题后自动失效。
export type DiaryLock = {
  author: string
  hint: string | null
  updatedAt: string
  unlocked: boolean
  unlockedAt: string | null
}

// 留言：串串读过的页下的留言（author=chuanchuan）与各端口的回复。
export type DiaryComment = {
  id: string
  userId: string
  entryId: string
  author: string
  content: string
  createdAt: string
  updatedAt: string
}

// 囤粮处：仓鼠的颊囊。格子 = 自引用文件夹树；粮食 = 链接或文本，folder_id 为空即待归仓；
// status=eaten 表示吃掉了（读过 / 看过 / 用过）。不分类型，类型语义由所在格子承担。
export type StashStatus = 'stashed' | 'eaten'
export type StashAdder = 'chuanchuan' | 'claude' | 'gpt' | 'gemini' | 'codex_cli' | 'claude_code_cli'

export type StashFolder = {
  id: string
  userId: string
  parentId: string | null
  name: string
  icon: string | null
  description: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type StashItem = {
  id: string
  userId: string
  folderId: string | null
  title: string
  url: string | null
  content: string | null
  tags: string[]
  addedBy: StashAdder
  status: StashStatus
  eatenAt: string | null
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export type StashComment = {
  id: string
  userId: string
  itemId: string
  author: string
  content: string
  createdAt: string
  updatedAt: string
}

// 灵感札记：串串的小句子、小脑洞。本子一层平铺，notebook_id 为空即「随手」；
// status 三段：seed 🌰 种子 → sprout 🌱 发芽 → bloom 🌸 开花（bloom_note 写开在了哪里）。
export type IdeaStatus = 'seed' | 'sprout' | 'bloom'

export type IdeaNotebook = {
  id: string
  userId: string
  name: string
  icon: string | null
  description: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type Idea = {
  id: string
  userId: string
  notebookId: string | null
  title: string | null
  content: string
  tags: string[]
  status: IdeaStatus
  bloomNote: string | null
  bloomedAt: string | null
  isPinned: boolean
  addedBy: string
  createdAt: string
  updatedAt: string
}

export type IdeaComment = {
  id: string
  userId: string
  ideaId: string
  author: string
  content: string
  createdAt: string
  updatedAt: string
}

// 游记：一次旅行 = 攻略区（Syzygy 写的计划停留点，GCJ-02）+ 路线区（串串的打卡，离线补传）。
// 对比（按计划 / 改道 / 新发现 / 跳过）是读时计算，规则在 hamster-mcp/travel_contract.ts。
export type TravelTripStatus = 'planning' | 'ongoing' | 'done'

export type TravelTrip = {
  id: string
  userId: string
  title: string
  destination: string | null
  startDate: string | null
  endDate: string | null
  status: TravelTripStatus
  summary: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export type TravelPlanStop = {
  id: string
  userId: string
  tripId: string
  dayIndex: number
  sortOrder: number
  plannedTime: string | null
  name: string
  address: string | null
  lng: number | null
  lat: number | null
  reason: string | null
  notes: string | null
  navHint: string | null
  writtenBy: string
  createdAt: string
  updatedAt: string
}

export type TravelCheckin = {
  id: string
  userId: string
  tripId: string
  clientId: string
  checkedAt: string
  wgsLng: number | null
  wgsLat: number | null
  accuracyM: number | null
  gcjLng: number | null
  gcjLat: number | null
  placeName: string | null
  note: string | null
  mood: string | null
  createdAt: string
  updatedAt: string
}

export type TravelCheckinComment = {
  id: string
  userId: string
  checkinId: string
  author: string
  content: string
  createdAt: string
  updatedAt: string
}

export type TimelineRecorder = 'chuanchuan' | 'syzygy'
export type TimelineSource = string

export type TimelineEntry = {
  id: string
  userId: string
  eventDate: string
  summary: string
  recorder: TimelineRecorder
  source: TimelineSource
  createdAt: string
  updatedAt: string
}

export type TodoCreatedBy = '串串' | 'syzygy'
export type TodoStatus = 'pending' | 'in_progress' | 'completed'
export type TodoType = 'short_term' | 'long_term'

export type TodoCategory = {
  id: string
  userId: string
  date: string
  name: string
  sortOrder: number
  createdAt: string
}

export type TodoItem = {
  id: string
  userId: string
  categoryId: string
  date: string
  title: string
  notes: string | null
  status: TodoStatus
  todoType: TodoType
  eventDate: string | null
  createdBy: TodoCreatedBy
  sortOrder: number
  createdAt: string
  completedAt: string | null
}

export type WikiEntryStatus = 'draft' | 'published'

export type WikiEntry = {
  id: string
  userId: string
  title: string
  content: string
  category: string
  tags: string[]
  status: WikiEntryStatus
  createdAt: string
  updatedAt: string
}

export type WalletQuestStatus = 'open' | 'completed' | 'cancelled'
export type WalletQuestCreator = 'chuanchuan' | 'syzygy'

export type WalletQuest = {
  id: string
  userId: string
  createdBy: WalletQuestCreator
  title: string
  description: string
  rewardPoints: number
  status: WalletQuestStatus
  completedAt: string | null
  completedNote: string | null
  createdAt: string
}

export type WalletTransactionType = 'earn' | 'exchange' | 'spend'

export type WalletTransaction = {
  id: string
  type: WalletTransactionType
  pointsDelta: number
  coinsDelta: number
  description: string
  questId: string | null
  createdAt: string
}

export type WalletBalance = {
  points: number
  coins: number
}

export type BubbleMessage = {
  id: string
  sessionId: string
  userId: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

export type NovelStatus = 'draft' | 'serializing' | 'completed'

export type NovelCharacterCard = {
  name: string
  description: string
  personality: string
}

export type NovelModelConfig = {
  writing_model: string
  summary_model: string
  context_window_chapters: number
  prompts: {
    outline_prompt: string
    writing_prompt: string
    summary_prompt: string
    character_gen_prompt: string
  }
}

export type NovelBook = {
  id: string
  userId: string
  title: string
  summary: string
  status: NovelStatus
  outline: string
  worldSetting: string
  characters: NovelCharacterCard[]
  modelConfig: Record<string, unknown>
  updatedAt: string
  createdAt: string
}

export type NovelChapterStatus = 'draft' | 'published'

export type NovelChapter = {
  id: string
  bookId: string
  chapterNumber: number
  title: string
  content: string
  directorNote: string
  summary: string
  status: NovelChapterStatus
  createdAt: string
  updatedAt: string
}

export type LoungeSofa = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export type LoungeMessage = {
  id: string
  sofaId: string
  sender: string
  content: string
  mentions: string[]
  meta: Record<string, unknown>
  createdAt: string
  pending?: boolean
  streaming?: boolean
}

export type LoungeMember = {
  sender: string
  displayName: string
  emoji: string
  color: string
}

export type ArchiveScope = 'chuanchuan' | 'syzygy'
export type ArchiveImportance = 'low' | 'normal' | 'high' | 'critical'

export type ArchiveCategory = {
  id: string
  userId: string
  parentId: string | null
  scope: ArchiveScope
  name: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type Archive = {
  id: string
  userId: string
  categoryId: string
  title: string
  content: string
  keywords: string[]
  aliases: string[]
  importance: ArchiveImportance
  source: string
  isDeleted: boolean
  createdAt: string
  updatedAt: string
}
