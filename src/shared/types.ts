// Types shared by the main process, preload and the React UI.

export const PLATFORMS = ['linkedin', 'reddit', 'x'] as const
export type Platform = (typeof PLATFORMS)[number]
export const PLATFORM_LABEL: Record<Platform, string> = { linkedin: 'LinkedIn', reddit: 'Reddit', x: 'X' }

// ---- accounts ----
export type ConnectionState = 'unknown' | 'checking' | 'connected' | 'disconnected' | 'blocked' | 'error'
export interface AccountState {
  platform: Platform
  state: ConnectionState
  checkedAt?: number
  detail?: string
  signingIn: boolean
}
export interface SignInEvent {
  platform: Platform
  phase: 'opened' | 'detected' | 'closed'
  already?: boolean
}

// ---- jobs ----
export type JobKind =
  | 'status' | 'discover' | 'comment' | 'publish' | 'editPost' | 'deletePost'
  | 'verifyRedditPost' | 'findRedditPost' | 'redditCounts' | 'healthCheck' | 'diagnostics'
  | 'engagement' | 'findComment'           // analytics (background, read-only)
  | 'readHistory'                          // writing style: our own latest posts and comments (read-only)
  | 'findPosts'                            // analytics: our posts published by hand, found by text (read-only)
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
export const WRITE_KINDS: JobKind[] = ['comment', 'publish', 'editPost', 'deletePost']

export interface JobError { message: string; code?: string; submissionPhase?: string }
export interface Job<T = unknown> {
  id: string
  kind: JobKind
  platform: Platform
  label: string
  args: Record<string, unknown>
  status: JobStatus
  background: boolean
  createdAt: number
  startedAt?: number
  finishedAt?: number
  result?: T
  error?: JobError
  userId?: string     // who started it (none: a background check by the app)
  userName?: string   // filled in for administrators' Activity view
  projectId?: string
}
export interface JobRequest {
  kind: JobKind
  platform: Platform
  args?: Record<string, unknown>
  label?: string
  background?: boolean
  projectId?: string
}
export type JobOutcome<T = unknown> =
  | { ok: true; jobId: string; value: T }
  | { ok: false; jobId: string; error: string; code?: string; submissionPhase?: string }

// ---- search results ----
export interface FoundPost {
  platform: Platform
  url: string
  title: string
  body: string
  author: string
  headline: string
  community: string
  postedAt: string
  relativeTime: string
  query: string
}
export interface DiscoverArgs {
  queries: string[]
  mustContain: string[]
  limit: number
  filters: { sort?: string; time?: string; datePosted?: string; order?: string }
}

// ---- Reddit posts (published by the user in Chrome) ----
export type RedditPostStatus =
  | 'draft_open'   // Chrome is open with the draft
  | 'submitted'    // Reddit created it (ID known), being verified
  | 'live'         // Reddit shows it, not removed
  | 'removed'      // Reddit removed it (filters, moderators, ...)
  | 'unconfirmed'  // no ID found yet: use "I've posted", paste the URL, or check again
  | 'cancelled'
export interface RedditDraft { subreddit: string; title: string; text: string; flair: string; projectId?: string; aiSuggestionId?: string }
export interface RedditPost extends RedditDraft {
  userId?: string
  id: string
  status: RedditPostStatus
  createdAt: number
  openedAt: number
  thingId?: string
  url?: string
  author?: string
  removedBy?: string
  checkedAt?: number
  checks: number
  note?: string
  prefilled?: boolean
}

// ---- system ----
// Appearance: follow macOS, or always light / dark.
export type ThemeSource = 'system' | 'light' | 'dark'
export const THEMES: ThemeSource[] = ['system', 'light', 'dark']
export interface SystemInfo {
  version: string
  electron: string
  chrome: { found: boolean; path?: string }
  dataDir: string
}
export interface LogLine { at: number; level: 'log' | 'warn' | 'error'; text: string }
export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string; code?: string }

// ---- application users ----
export type Role = 'admin' | 'member'
export interface PublicUser {
  id: string
  email: string
  name: string
  role: Role
  active: boolean
  accountType: 'individual' | 'organization'
  authProvider: 'local' | 'central'
  createdAt: number
  lastLoginAt?: number
}
export interface AuthState { needsSetup: boolean; user: PublicUser | null }
export interface NewUserInput { name: string; email: string; password: string; role: Role }
export interface ActivityEntry {
  id: number; userId?: string; userName?: string; projectId?: string; action: string
  entityType?: string; entityId?: string; platform?: Platform; status: 'success' | 'failure'; detail?: string; createdAt: number
}

// ---- projects ----
// ai (T17): keyword boxes only highlight; every post (but leave-out words) goes to the AI match score.
export type MatchingMode = 'strict' | 'high_recall' | 'ai'
export const MAX_SEARCH_PHRASES = 5        // per platform, in a project
export const MAX_POSTS_PER_PHRASE = 20     // posts read per search phrase (Reddit, X, Quick search)
// time: Reddit's search period; X: day / week / month / all (a since: date). datePosted: LinkedIn's.
export interface PlatformFilters { sort?: string; time?: string; datePosted?: string; order?: string; limit?: number }
// What a new project searches: posts from the last 7 days on every platform.
// Projects saved earlier keep what they had (X without a time: any time).
export const NEW_PROJECT_FILTERS: Record<Platform, PlatformFilters> = { linkedin: { datePosted: 'past-week' }, reddit: { time: 'week' }, x: { time: 'week' } }
export interface ProjectPlatform {
  platform: Platform
  enabled: boolean
  searchQueries: string[]
  requiredKeywordGroups: string[][]   // added to the project's groups
  excludeKeywords: string[]           // added to the project's exclusions
  filters: PlatformFilters
}
export interface ProjectInput {
  name: string
  description: string
  context: string
  brandRules: string
  matchingMode: MatchingMode
  requiredKeywordGroups: string[][]
  excludeKeywords: string[]
  autoGenerate: boolean
  webSearch: boolean                  // "Find new posts" also asks the AI to search the web (T02)
  platforms: Record<Platform, ProjectPlatform>
}
export interface Project extends ProjectInput {
  id: string
  userId: string
  ownerName?: string
  createdAt: number
  updatedAt: number
  stats: { posts: number; newPosts: number; comments: number; lastDiscoveryAt?: number }
}

// ---- discovered posts (the inbox) ----
export type PostStatus = 'new' | 'commented' | 'dismissed'
export interface EngagementCounts { likes: number | null; comments: number | null; shares: number | null; views: number | null }
export interface DiscoveredPost {
  id: string
  projectId: string
  platform: Platform
  url: string
  title: string
  body: string
  author: string
  authorHeadline: string
  community: string
  postedAt?: number
  postedAtApprox: boolean
  relativeTime: string
  firstSeenAt: number
  fetchedAt: number
  counts: EngagementCounts            // null = unknown, never shown as 0
  discoveryQuery: string
  keywordMatches: string[][]          // matched keywords, per keyword group
  status: PostStatus
  source: PostSource
  match?: PostMatch                   // the AI's match with the product; absent: not scored yet
  // undoable: marked posted by hand and not found on the platform yet ("Not posted after all").
  myComments: { id: string; text: string; status: 'posted' | 'failed'; at: number; edited?: boolean; undoable: boolean }[]
  ai?: ReplySuggestion                // the latest AI suggestion, if any
}
// search: the platform's own search; web: the AI's web search (T02).
export type PostSource = 'search' | 'web'
// How well a post matches the product, 0 to 100, scored for every found post (T02).
export interface PostMatch { score: number; why: string; at: number }
// Strong (70+) is shown in Discovery by default; Moderate (40–69) and Weak (below 40) one click away.
export const STRONG_MATCH = 70
export const MODERATE_MATCH = 40
export type MatchLevel = 'strong' | 'moderate' | 'weak'
export const matchLevel = (score: number): MatchLevel => (score >= STRONG_MATCH ? 'strong' : score >= MODERATE_MATCH ? 'moderate' : 'weak')
export const MATCH_LABEL: Record<MatchLevel, string> = { strong: 'Strong match', moderate: 'Moderate match', weak: 'Weak match' }
// Discovery shows strong matches by default; posts not scored yet have their own filter.
export type PostMatchFilter = MatchLevel | 'unscored' | 'all'
export type PostSort = 'fetched' | 'posted' | 'engagement' | 'fit'
// AI filter of the inbox: has a draft or not, or drafts that mention the project. (Fit is the match filter, T02.)
export type PostAiFilter = 'any' | 'drafted' | 'not_drafted' | 'mentions'
export interface PostQuery {
  projectId: string
  platforms?: Platform[]
  status?: PostStatus | 'all'
  from?: number          // fetched_at range (ms)
  to?: number
  search?: string
  ai?: PostAiFilter
  match?: PostMatchFilter
  sort?: PostSort
  page?: number          // 1-based
  pageSize?: number
}
export interface PostPage {
  items: DiscoveredPost[]
  total: number
  page: number
  pageSize: number
  byPlatform: Record<Platform, number>
  byStatus: Record<PostStatus, number>
  byMatch: Record<MatchLevel, number> & { unscored: number }
  scoring: boolean       // the AI is scoring this project's posts right now
  scoringProgress?: { scored: number; total: number }
  scoringError?: string  // why the last scoring run stopped early
}
// Why found posts were left out by the project's keywords.
export interface LeftOut { total: number; byBox: number[]; excluded: number; other: number }
// One "Find new posts": each platform's search, then the AI's web search.
export interface DiscoveryRun { platforms: DiscoveryResult[]; web?: WebFindResult }
export interface WebFindResult { ok: boolean; found: number; added: number; searches: number; queries?: { query: string; results: number }[]; error?: string; code?: string }
export interface MatchRun { scored: number; left: number; calls: number }
// An X phrase with no posts: X's "No results" page, an error or sign-in page,
// or nothing at all (X may be limiting searches).
export interface EmptyPhrase { phrase: string; shown: 'no_results' | 'error' | 'signed_out' | 'nothing' }
export interface DiscoveryResult {
  platform: Platform
  ok: boolean
  searched?: number      // posts the platform search returned (each counted once)
  leftOut?: LeftOut      // of those, not kept: missing a word from box 1, box 2… or a leave-out word
  emptyPhrases?: EmptyPhrase[] // X: phrases that found no posts, and what X showed
  found: number
  added: number
  updated: number
  duplicates: number
  error?: string
  code?: string
}

// ---- AI ----
export type PromotionType = 'promotional' | 'subtle_promotion' | 'non_promotional'
export type PromotionRequest = 'auto' | 'none' | 'subtle' | 'promotional'
export type Angle = 'answer' | 'experience' | 'practical_tip' | 'counterpoint' | 'question'
// The angles offered and picked (Rahul, 20 Nov 2026: no Own experience or Counterpoint);
// the other two stay in the type so older versions still show their label.
export const ANGLES: Angle[] = ['answer', 'practical_tip', 'question']
export const ANGLE_LABEL: Record<Angle, string> = { answer: 'Direct answer', experience: 'Own experience', practical_tip: 'Practical tip', counterpoint: 'Counterpoint', question: 'A real question' }
export type FitStrength = 'strong' | 'moderate' | 'weak'
export interface ReplySuggestion {
  id: string
  kind: 'analysis' | 'regenerate'
  createdAt: number
  model: string
  summary: string          // from the analysis ("what the post says")
  whyPost: string          // "Why this post?"
  fitStrength: FitStrength
  relevanceScore: number
  respondingTo: string     // the detail of the post the reply answers
  comment: string          // the suggested reply (editable before posting)
  whyComment: string       // "Why this comment?"
  watchOut: string
  promotionType: PromotionType
  requestedPromotion: PromotionRequest
  productFit: 'direct' | 'adjacent' | 'none'
  angle: Angle
  version: number          // 1 = first suggestion
  versions: number
}
export interface RegenerateOptions { promotion?: PromotionRequest; angle?: Angle | 'auto' }
export interface PostDraftRequest {
  projectId?: string
  platform: Platform
  brief: string
  keyPoints?: string
  link?: string
  promotion: PromotionRequest
  length: 'short' | 'medium' | 'long'
}
// copyWarning: the draft repeats words from the person's earlier writing (T07).
export interface PostDraft { id: string; platform: Platform; title: string; body: string; why: string; claimsToCheck: string[]; promotionType: PromotionType; copyWarning?: string }
export interface AiUsageWindow { calls: number; failures: number; inputTokens: number; outputTokens: number; cacheReadTokens: number }
export interface AiStatus {
  configured: boolean
  source: 'settings' | 'env' | 'test' | 'none'   // where the key comes from
  model: string
  keyHint?: string                               // last 4 characters of a stored key
  usage?: { day: AiUsageWindow; month: AiUsageWindow }
}
// AI project setup: a new project's fields filled in from its website, for
// the person to review and edit before saving (nothing is saved here).
// Reshuffle search phrases (T19): the project as the editor holds it (it may not be saved yet).
export interface PhraseRequest { platform: Platform; name: string; description: string; context: string; current: string[]; projectId?: string }

export interface ProjectSetupResult {
  input: ProjectInput
  url: string                                   // where the site was read (after redirects); '' with documents only
  pages: { url: string; title: string }[]       // the pages read
  documents: { name: string; truncated: boolean }[]   // the product documents read (truncated: only the start fitted)
  notes: { context: string; keywords: string; searchPhrases: string; brandRules: string }   // where each part came from
  gaps: string[]                                // what the site and documents did not say, to check or add
}
export interface ProjectSetupProgress { stage: 'reading' | 'documents' | 'analysing'; pages: number; documents?: number; current?: string }
// A product document chosen for AI setup (its file stays on disk; the window only gets this ID).
export interface PickedDocument { id: string; name: string; size: number; error?: string }
export const AI_MODELS: { id: string; label: string }[] = [
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
]

// ---- reports and dashboard ----
// A report lists what happened in a date range, by when it happened (not by
// when the post was found): comments, posts, edits and deletions.
export type ReportAction = 'comment' | 'post' | 'post_edited' | 'post_deleted'
export interface ReportQuery {
  from: number            // ms, inclusive
  to: number              // ms, exclusive
  projectId?: string      // every project when empty
  platforms?: Platform[]  // every platform when empty
  userId?: string         // administrators: one person (members always see only their own)
}
export interface ReportRow {
  id: string
  action: ReportAction
  at: number                      // when it happened
  platform: Platform
  projectId: string | null
  projectName: string
  userId: string | null
  userName: string
  status: string                  // posted, failed, published, deleted, live, removed, unconfirmed, submitted, edited
  ok: boolean
  url: string                     // the post replied to, or the post created
  // the post replied to (comments)
  replyTo: { title: string; text: string; author: string; community: string; postedAt: number | null; postedAtApprox: boolean; foundAt: number | null } | null
  // AI
  match: { score: number; why: string } | null   // the replied post's latest match with the product (T02)
  whyComment: string              // or why the AI wrote a post draft that way
  aiDraft: string                 // the AI text it started from ('' when written by hand)
  promotionType: string           // of the AI draft
  edited: boolean | null          // null: not from an AI draft
  // what was posted
  title: string                   // Reddit post title
  text: string
  community: string               // subreddit of a Reddit post
  checkedAt: number | null        // Reddit: last check of the post
  error: string
}
export interface ReportCounts {
  comments: number                // posted
  commentsFailed: number
  posts: number                   // published (LinkedIn, X; Reddit live, submitted)
  postsRemoved: number            // Reddit removed it
  postsUnconfirmed: number        // Reddit: not confirmed yet
  postsFailed: number
  edits: number
  deletes: number
  fromAi: number                  // comments and posts that started as an AI draft
  aiEdited: number                // of those, changed before posting
  found: number                   // posts discovered
  aiRequests: number              // AI suggestions and drafts made
}
export interface ReportGroup { key: string; label: string; counts: ReportCounts }
export interface Report {
  query: ReportQuery
  generatedAt: number
  generatedBy: string
  scope: string                   // e.g. "All projects · all platforms · everyone"
  totals: ReportCounts
  byPlatform: ReportGroup[]
  byProject: ReportGroup[]
  byUser: ReportGroup[]
  byDay: ReportGroup[]            // key YYYY-MM-DD (this Mac's time zone)
  rows: ReportRow[]               // newest first
  truncated: boolean              // more than the row limit; counts are still complete
}
export type ReportFormat = 'csv' | 'pdf'
export interface DashboardData {
  generatedAt: number
  projectId: string | null        // null: every project
  last7: ReportCounts
  last30: ReportCounts
  previous7: ReportCounts         // the 7 days before last7, for the trend
  days: ReportGroup[]             // the last 30 days, oldest first
  byPlatform: ReportGroup[]       // last 30 days
  byProject: ReportGroup[]        // last 30 days
  recent: ReportRow[]             // latest actions
  waiting: { newPosts: number; withDraft: number }
}

// ---- analytics: engagement on our published posts and comments ----
// A metric is null when the platform does not give it ("N/A"), never 0.
//   likes:   LinkedIn reactions (all types) · X likes · Reddit score (upvotes minus downvotes)
//   replies: comments on a post / replies to a comment
//   shares:  LinkedIn reposts · X reposts · Reddit: N/A
//   views:   X views · LinkedIn impressions (own posts, from its analytics page) · Reddit: N/A
export interface EngagementMetrics { likes: number | null; replies: number | null; shares: number | null; views: number | null }
// Platform extras: X quotes, bookmarks; LinkedIn reaction types, members
// reached, saves, sends, profile viewers, followers gained; Reddit upvote ratio.
export type EngagementExtra = Record<string, number | Record<string, number> | boolean | null>
export type EngagementKind = 'post' | 'comment'
// active: checked on a schedule · done: past 90 days, final numbers kept ·
// gone: deleted or removed · untrackable: its ID could not be found for sure.
export type EngagementState = 'active' | 'done' | 'gone' | 'untrackable'
export interface EngagementItem extends EngagementMetrics {
  id: string
  kind: EngagementKind
  platform: Platform
  projectId: string | null
  projectName: string
  userId: string | null
  userName: string
  text: string                 // our post or comment
  url: string                  // the post, or the comment itself when its link is known
  parentUrl: string            // comments: the post they reply to
  publishedAt: number
  state: EngagementState
  note: string                 // why untrackable / gone, last error
  needsLink: boolean           // a LinkedIn or X post published by hand with no link yet (found on Check, or Add link)
  postId: string | null        // posts: the post in the app (for Add link)
  undoable: boolean            // marked posted by hand and not found yet: "Not posted after all" removes it
  extra: EngagementExtra
  metricsAt: number | null     // last successful check
  nextCheckAt: number | null
  checks: number
}
export interface EngagementSnapshot extends EngagementMetrics { at: number; extra: EngagementExtra; source: string }
export interface AnalyticsQuery extends ReportQuery { kinds?: EngagementKind[] }
export interface AnalyticsTotals extends EngagementMetrics { items: number; tracked: number }
export interface AnalyticsGroup { key: string; label: string; totals: AnalyticsTotals }
export interface AnalyticsDay extends EngagementMetrics { key: string }   // engagement gained that day (YYYY-MM-DD)
export interface AnalyticsData {
  from: number
  to: number
  generatedAt: number
  totals: AnalyticsTotals          // items published in the range: their latest numbers
  previous: AnalyticsTotals        // the same length of time just before
  byPlatform: AnalyticsGroup[]
  byProject: AnalyticsGroup[]
  byKind: AnalyticsGroup[]
  days: AnalyticsDay[]             // engagement gained per day in the range (from snapshots)
  items: EngagementItem[]          // most engaged first
  untrackable: number
  limits: AnalyticsLimitsStatus
}
export interface AnalyticsItemDetail { item: EngagementItem; snapshots: EngagementSnapshot[] }
// Page checks per platform per day (LinkedIn, X: page loads; Reddit: API
// requests). Checks run only when someone clicks Check or Refresh now.
export interface AnalyticsSettings { linkedinPerDay: number; xPerDay: number; redditPerDay: number }
export interface AnalyticsLimitsStatus { settings: AnalyticsSettings; usedToday: Record<Platform, number> }
// A manual check of the posts and comments published on one day (Analytics).
export type AnalyticsCheckStatus = 'waiting' | 'running' | 'done' | 'not_connected' | 'limit' | 'busy' | 'nothing'
export interface AnalyticsCheckPlatform {
  status: AnalyticsCheckStatus
  total: number        // items to check (or to find, for older comments)
  done: number
  fresh: number        // skipped: checked in the last 30 minutes
  left: number         // not checked: today's limit reached
}
export interface AnalyticsCheckState {
  day: string                          // which check: YYYY-MM-DD (one day) or week:/month:YYYY-MM-DD (last 7 or 30 days to that day)
  from: number
  to: number
  platform: Platform | null            // one platform's Check; null for Check all
  running: boolean
  startedAt: number
  finishedAt: number | null
  platforms: Record<Platform, AnalyticsCheckPlatform>
}
// What a day's Check would use, per platform, against today's limit.
export interface AnalyticsDayEstimate {
  platforms: Record<Platform, {
    items: number      // posts and comments to check
    cost: number       // page loads (LinkedIn, X) or API requests (Reddit) they need
    used: number       // used today
    limit: number      // per day
  }>
}

// ---- posting limits (per platform, per connected account; fixed) ----
export type WriteKind = 'comment' | 'post'
export const WRITE_LIMITS: Record<WriteKind, { perDay: number; cooldownMs: number }> = {
  comment: { perDay: 5, cooldownMs: 5 * 60_000 },
  post: { perDay: 5, cooldownMs: 10 * 60_000 },
}
export interface WriteLimitState {
  used: number                       // today (local day)
  limit: number
  nextAt: number | null              // when the next one is allowed (null: now)
  reason: 'cooldown' | 'daily' | null
}
export interface WriteLimitsStatus { now: number; platforms: Record<Platform, Record<WriteKind, WriteLimitState>> }

// ---- writing style (T07) ----
// How the person writes English on one platform (never what about), learned
// only when they ask. Used in reply and post drafts when enabled.
export interface StyleProfileView {
  platform: Platform
  exists: boolean
  enabled: boolean
  keepHouseStyle: boolean        // the house rules (no emoji, dashes, hashtags) win over this style
  description: string
  styleWords: string[]
  measured: string[]             // the measurements, as short lines
  samples: number                // English items the description was made from
  available: { platform: number; pasted: number }   // items the next learn would use (never the app's own posts)
  describedAt: number | null
  platformReadAt: number | null
  refreshSuggested: boolean      // last read from the platform over 30 days ago
  canReadPlatform: boolean       // its history can be read (LinkedIn, Reddit, X)
  note: string                   // e.g. why there is no description yet
  lastRead?: { found: number; added: number }   // only in the answer to a platform read: posts and comments found, and new ones
}
export const STYLE_MIN_SAMPLES = 5
export const STYLE_READ_PER_KIND = 10     // posts and comments read from the platform, and learned from, at most of each
export const STYLE_REFRESH_DAYS = 30

// ---- news (T05) ----
// A story from Google News for a project, ranked by AI for the project.
export interface NewsItem {
  id: string
  title: string
  outlet: string
  link: string
  publishedAt: number | null
  coverage: number               // outlets covering the story (trending)
  topic: string
  relevance: number | null       // null: not ranked (yet)
  why: string                    // why it matters to the project's audience
  angle: string                  // a post angle
  status: 'new' | 'drafted' | 'dismissed'
}
export interface NewsState {
  topics: string[]
  items: NewsItem[]              // new and drafted, best first
  refreshedAt: number | null
  minRelevance: number           // the main list; the rest are "less relevant"
}
// A post drafted from a story, for Compose.
export interface NewsDraft extends PostDraft { newsId: string; projectId: string; newsTitle: string; newsOutlet: string }
export interface NewsRefreshResult extends NewsState {
  added: number                  // new stories this time
  ranked: number
  reused: boolean                // fetched less than 30 minutes ago: nothing new was fetched
  failedTopics: string[]         // topics Google News could not answer for
  emptyTopics: string[]          // topics with no news this week, even searched word by word
}
