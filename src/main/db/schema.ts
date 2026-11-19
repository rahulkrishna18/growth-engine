// SQL for the schema migrations (see migrations.ts). Timestamps are
// milliseconds since the epoch (UTC), the same values the app already uses.
// JSON columns are TEXT.

// 1: what the app stores today (job history, Reddit posts, account status,
// settings). Later phases add users, projects, discovered posts, comments
// and reports in their own migrations.
export const SQL_001_CORE = `
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,                -- JSON
  updated_at  INTEGER NOT NULL
);

CREATE TABLE social_accounts (
  platform    TEXT PRIMARY KEY CHECK (platform IN ('linkedin', 'reddit', 'x')),
  state       TEXT NOT NULL,
  checked_at  INTEGER,
  detail      TEXT,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE jobs (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL,
  platform          TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  label             TEXT NOT NULL,
  args              TEXT NOT NULL DEFAULT '{}',   -- JSON
  status            TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  background        INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  started_at        INTEGER,
  finished_at       INTEGER,
  result            TEXT,                         -- JSON
  error_message     TEXT,
  error_code        TEXT,
  submission_phase  TEXT
);
CREATE INDEX idx_jobs_created ON jobs (created_at);
CREATE INDEX idx_jobs_platform_kind ON jobs (platform, kind, created_at);
CREATE INDEX idx_jobs_open ON jobs (status) WHERE status IN ('queued', 'running');

-- Posts the user created. Reddit drafts published in Chrome today; LinkedIn
-- and X posts join here when posts are recorded per project.
CREATE TABLE created_posts (
  id            TEXT PRIMARY KEY,
  platform      TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  status        TEXT NOT NULL,
  subreddit     TEXT,
  title         TEXT NOT NULL DEFAULT '',
  body          TEXT NOT NULL DEFAULT '',
  flair         TEXT,
  external_ref  TEXT,                             -- e.g. Reddit t3_<id>
  url           TEXT,
  author        TEXT,
  removed_by    TEXT,
  note          TEXT,
  prefilled     INTEGER,
  checks        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  opened_at     INTEGER,
  checked_at    INTEGER,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_created_posts_created ON created_posts (platform, created_at);
CREATE INDEX idx_created_posts_ref ON created_posts (platform, external_ref);
`

// 3: application users (local login now; central organisation or individual
// login later), sessions, the activity log, and an owner on existing records.
export const SQL_003_USERS = `
-- Reserved for central login: users may later belong to an organisation.
CREATE TABLE organizations (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  external_id  TEXT,
  created_at   INTEGER NOT NULL
);

CREATE TABLE users (
  id               TEXT PRIMARY KEY,
  email            TEXT NOT NULL,                  -- lower-cased
  name             TEXT NOT NULL,
  password_hash    TEXT,                           -- bcrypt; NULL for centrally authenticated users
  role             TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  account_type     TEXT NOT NULL DEFAULT 'individual' CHECK (account_type IN ('individual', 'organization')),
  organization_id  TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  auth_provider    TEXT NOT NULL DEFAULT 'local' CHECK (auth_provider IN ('local', 'central')),
  external_id      TEXT,                           -- id at the central identity provider
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  last_login_at    INTEGER
);
CREATE UNIQUE INDEX idx_users_email ON users (email);

-- A signed-in session. Only a hash of the token is stored.
CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,                  -- sha256(token)
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remember      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions (user_id);

-- Append-only record of what people did (sign-in, users, projects, ...).
-- user_name is a snapshot so the record stays readable if the user changes.
CREATE TABLE activity_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  user_name    TEXT,
  project_id   TEXT,
  action       TEXT NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  platform     TEXT,
  status       TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failure')),
  detail       TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_activity_user ON activity_log (user_id, created_at);
CREATE INDEX idx_activity_created ON activity_log (created_at);

ALTER TABLE jobs ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE created_posts ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX idx_jobs_user ON jobs (user_id, created_at);
CREATE INDEX idx_created_posts_user ON created_posts (user_id, created_at);
`

// 4: projects, their discovery settings, discovered posts (with full-text
// search), published comments, and a project on jobs and created posts.
export const SQL_004_PROJECTS = `
CREATE TABLE projects (
  id                       TEXT PRIMARY KEY,
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- owner
  organization_id          TEXT REFERENCES organizations(id) ON DELETE SET NULL,  -- future sharing
  name                     TEXT NOT NULL,
  description              TEXT NOT NULL DEFAULT '',
  context                  TEXT NOT NULL DEFAULT '',     -- audience, positioning, facts (used by AI)
  brand_rules              TEXT NOT NULL DEFAULT '',     -- what AI-written text must never do
  matching_mode            TEXT NOT NULL DEFAULT 'strict' CHECK (matching_mode IN ('strict', 'high_recall')),
  required_keyword_groups  TEXT NOT NULL DEFAULT '[]',   -- JSON string[][]
  exclude_keywords         TEXT NOT NULL DEFAULT '[]',   -- JSON string[]
  auto_generate            INTEGER NOT NULL DEFAULT 0,   -- AI drafts right after discovery
  created_at               INTEGER NOT NULL,
  updated_at               INTEGER NOT NULL,
  deleted_at               INTEGER                       -- soft delete: history and reports keep their project
);
CREATE INDEX idx_projects_user ON projects (user_id, deleted_at);

-- Per-platform discovery settings. Keyword groups and exclusions here are
-- added to the project's; search phrases are per platform only.
CREATE TABLE project_platforms (
  project_id               TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  platform                 TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  enabled                  INTEGER NOT NULL DEFAULT 1,
  search_queries           TEXT NOT NULL DEFAULT '[]',
  required_keyword_groups  TEXT NOT NULL DEFAULT '[]',
  exclude_keywords         TEXT NOT NULL DEFAULT '[]',
  filters                  TEXT NOT NULL DEFAULT '{}',   -- sort, time, datePosted, order, limit
  PRIMARY KEY (project_id, platform)
);

CREATE TABLE discovered_posts (
  id                TEXT PRIMARY KEY,
  user_id           TEXT REFERENCES users(id) ON DELETE SET NULL,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  platform          TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  external_id       TEXT NOT NULL,                 -- stable post key: t3_<id>, x:<id>, li:activity:<id>, or the clean URL
  url               TEXT NOT NULL,                 -- canonical link
  title             TEXT NOT NULL DEFAULT '',
  body              TEXT NOT NULL DEFAULT '',      -- cleaned for display
  raw_body          TEXT NOT NULL DEFAULT '',      -- as discovered, kept for re-cleaning
  author            TEXT NOT NULL DEFAULT '',
  author_headline   TEXT NOT NULL DEFAULT '',
  community         TEXT NOT NULL DEFAULT '',
  posted_at         INTEGER,                       -- original post time (NULL: unknown)
  posted_at_approx  INTEGER NOT NULL DEFAULT 0,    -- 1: estimated from "16h"
  relative_time     TEXT NOT NULL DEFAULT '',
  first_seen_at     INTEGER NOT NULL,
  fetched_at        INTEGER NOT NULL,              -- last time discovery saw it
  like_count        INTEGER,                       -- NULL: unknown (never shown as 0)
  comment_count     INTEGER,
  share_count       INTEGER,
  view_count        INTEGER,
  counts_at         INTEGER,
  discovery_query   TEXT NOT NULL DEFAULT '',
  keyword_matches   TEXT NOT NULL DEFAULT '[]',    -- JSON: matched keywords per group
  content_hash      TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'commented', 'dismissed')),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_posts_key ON discovered_posts (project_id, platform, external_id);
CREATE INDEX idx_posts_fetched ON discovered_posts (project_id, fetched_at);
CREATE INDEX idx_posts_posted ON discovered_posts (project_id, posted_at);
CREATE INDEX idx_posts_status ON discovered_posts (project_id, status);
CREATE INDEX idx_posts_hash ON discovered_posts (project_id, platform, content_hash);

CREATE VIRTUAL TABLE discovered_posts_fts USING fts5 (
  title, body, author, community, content = 'discovered_posts', content_rowid = 'rowid', tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER discovered_posts_ai AFTER INSERT ON discovered_posts BEGIN
  INSERT INTO discovered_posts_fts (rowid, title, body, author, community) VALUES (new.rowid, new.title, new.body, new.author, new.community);
END;
CREATE TRIGGER discovered_posts_ad AFTER DELETE ON discovered_posts BEGIN
  INSERT INTO discovered_posts_fts (discovered_posts_fts, rowid, title, body, author, community) VALUES ('delete', old.rowid, old.title, old.body, old.author, old.community);
END;
CREATE TRIGGER discovered_posts_au AFTER UPDATE OF title, body, author, community ON discovered_posts BEGIN
  INSERT INTO discovered_posts_fts (discovered_posts_fts, rowid, title, body, author, community) VALUES ('delete', old.rowid, old.title, old.body, old.author, old.community);
  INSERT INTO discovered_posts_fts (rowid, title, body, author, community) VALUES (new.rowid, new.title, new.body, new.author, new.community);
END;

-- Comments the app posted (or tried to), with the post and project they belong to.
CREATE TABLE comments (
  id                TEXT PRIMARY KEY,
  user_id           TEXT REFERENCES users(id) ON DELETE SET NULL,
  project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
  post_id           TEXT REFERENCES discovered_posts(id) ON DELETE SET NULL,
  platform          TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  post_url          TEXT NOT NULL,
  text              TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('posted', 'failed')),
  job_id            TEXT,
  error_message     TEXT,
  error_code        TEXT,
  submission_phase  TEXT,
  created_at        INTEGER NOT NULL,
  posted_at         INTEGER
);
CREATE INDEX idx_comments_user ON comments (user_id, created_at);
CREATE INDEX idx_comments_project ON comments (project_id, created_at);
CREATE INDEX idx_comments_post ON comments (post_id);
CREATE UNIQUE INDEX idx_comments_job ON comments (job_id) WHERE job_id IS NOT NULL;

ALTER TABLE jobs ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE created_posts ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
CREATE INDEX idx_jobs_project ON jobs (project_id, created_at);
CREATE INDEX idx_created_posts_project ON created_posts (project_id, created_at);

-- Keep earlier work in the records reports read: comments and LinkedIn/X
-- posts from the job history (no project; the owner is the job's).
INSERT INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, job_id, error_message, error_code, submission_phase, created_at, posted_at)
SELECT lower(hex(randomblob(16))), user_id, NULL, NULL, platform, json_extract(args, '$.url'), json_extract(args, '$.text'),
       CASE status WHEN 'succeeded' THEN 'posted' ELSE 'failed' END, id, error_message, error_code, submission_phase, created_at,
       CASE status WHEN 'succeeded' THEN COALESCE(finished_at, created_at) END
FROM jobs
WHERE kind = 'comment' AND status IN ('succeeded', 'failed') AND json_valid(args)
  AND json_extract(args, '$.url') IS NOT NULL AND json_extract(args, '$.text') IS NOT NULL;

INSERT INTO created_posts (id, platform, status, body, url, user_id, project_id, created_at, updated_at)
SELECT lower(hex(randomblob(16))), platform, 'published', COALESCE(json_extract(args, '$.text'), ''), json_extract(result, '$.url'), user_id, NULL,
       created_at, COALESCE(finished_at, created_at)
FROM jobs
WHERE kind = 'publish' AND status = 'succeeded' AND platform IN ('linkedin', 'x') AND json_valid(args) AND json_valid(result)
  AND json_extract(result, '$.url') IS NOT NULL;
`

// 5: AI suggestions (every version kept: regenerating needs the earlier ones,
// reports show what was suggested) and AI usage (tokens per call, limits).
export const SQL_005_AI = `
CREATE TABLE ai_suggestions (
  id                   TEXT PRIMARY KEY,
  kind                 TEXT NOT NULL CHECK (kind IN ('analysis', 'regenerate', 'post_draft')),
  post_id              TEXT REFERENCES discovered_posts(id) ON DELETE CASCADE,   -- replies
  project_id           TEXT REFERENCES projects(id) ON DELETE SET NULL,
  user_id              TEXT REFERENCES users(id) ON DELETE SET NULL,
  platform             TEXT CHECK (platform IN ('linkedin', 'reddit', 'x')),
  model                TEXT NOT NULL,
  summary              TEXT,             -- what the post says
  why_post             TEXT,             -- "Why this post?"
  fit_strength         TEXT,             -- strong / moderate / weak
  relevance_score      INTEGER,
  responding_to        TEXT,             -- the detail of the post the reply answers
  comment              TEXT,             -- suggested reply
  why_comment          TEXT,             -- "Why this comment?"
  watch_out            TEXT,
  promotion_type       TEXT,             -- promotional / subtle_promotion / non_promotional
  requested_promotion  TEXT,             -- what the person asked for (auto when not set)
  product_fit          TEXT,             -- direct / adjacent / none
  angle                TEXT,
  post_title           TEXT,             -- post drafts
  post_body            TEXT,
  claims_to_check      TEXT,             -- JSON string[]
  brief                TEXT,             -- what the person asked a post draft to be about
  input_tokens         INTEGER NOT NULL DEFAULT 0,
  output_tokens        INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens    INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens   INTEGER NOT NULL DEFAULT 0,
  created_at           INTEGER NOT NULL
);
CREATE INDEX idx_ai_post ON ai_suggestions (post_id, created_at);
CREATE INDEX idx_ai_project ON ai_suggestions (project_id, created_at);

CREATE TABLE ai_usage (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             TEXT REFERENCES users(id) ON DELETE SET NULL,
  project_id          TEXT,
  kind                TEXT NOT NULL,
  model               TEXT NOT NULL,
  input_tokens        INTEGER NOT NULL DEFAULT 0,
  output_tokens       INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
  ok                  INTEGER NOT NULL,
  note                TEXT,
  created_at          INTEGER NOT NULL
);
CREATE INDEX idx_ai_usage_user ON ai_usage (user_id, created_at);
CREATE INDEX idx_ai_usage_created ON ai_usage (created_at);

ALTER TABLE comments ADD COLUMN suggestion_id TEXT REFERENCES ai_suggestions(id) ON DELETE SET NULL;
ALTER TABLE comments ADD COLUMN edited INTEGER;          -- 1: the person changed the AI suggestion before posting
ALTER TABLE created_posts ADD COLUMN ai_suggestion_id TEXT REFERENCES ai_suggestions(id) ON DELETE SET NULL;
`

// 6: analytics. Our comments get their own ID and link on the platform (so
// their likes and replies can be read later); every published post and
// comment we track gets a row with its latest numbers and next check, and
// each check adds a snapshot. A metric is NULL when the platform does not
// give it (shown as N/A), never 0.
export const SQL_006_ANALYTICS = `
ALTER TABLE comments ADD COLUMN external_id TEXT;   -- t1_<id> · x:<id> · urn:li:comment:(...)
ALTER TABLE comments ADD COLUMN comment_url TEXT;
ALTER TABLE comments ADD COLUMN id_source   TEXT;   -- captured (when posted) · matched (found later by exact text and account) · untrackable
ALTER TABLE comments ADD COLUMN id_note     TEXT;   -- why it is untrackable

CREATE TABLE engagement_targets (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('post', 'comment')),
  ref_id         TEXT NOT NULL,                     -- created_posts.id or comments.id
  platform       TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  user_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
  project_id     TEXT REFERENCES projects(id) ON DELETE SET NULL,
  external_id    TEXT NOT NULL DEFAULT '',          -- what the collector looks for ('' when untrackable)
  page_url       TEXT NOT NULL DEFAULT '',          -- the page that shows it (a comment: its post)
  published_at   INTEGER NOT NULL,
  state          TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'done', 'gone', 'untrackable')),
  note           TEXT,
  next_check_at  INTEGER,
  checks         INTEGER NOT NULL DEFAULT 0,
  misses         INTEGER NOT NULL DEFAULT 0,        -- checks in a row that did not find it
  likes          INTEGER,
  replies        INTEGER,
  shares         INTEGER,
  views          INTEGER,
  extra          TEXT NOT NULL DEFAULT '{}',
  metrics_at     INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (kind, ref_id)
);
CREATE INDEX idx_eng_due ON engagement_targets (platform, state, next_check_at);
CREATE INDEX idx_eng_published ON engagement_targets (published_at);

CREATE TABLE engagement_snapshots (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  target_id    TEXT NOT NULL REFERENCES engagement_targets(id) ON DELETE CASCADE,
  captured_at  INTEGER NOT NULL,
  likes        INTEGER,
  replies      INTEGER,
  shares       INTEGER,
  views        INTEGER,
  extra        TEXT NOT NULL DEFAULT '{}',
  source       TEXT NOT NULL                        -- page_data · post_analytics · api
);
CREATE INDEX idx_eng_snap ON engagement_snapshots (target_id, captured_at);
`

// 7: writing style (T07). One profile per platform (social accounts are shared
// on this Mac): the measured style, the AI's description of it and the style
// words, made only when someone asks. Samples read from the platform or
// pasted are kept on this Mac only, to measure the style and for the copy
// check; posts and comments made in the app are read from their own tables.
export const SQL_007_STYLE = `
CREATE TABLE style_profiles (
  platform          TEXT PRIMARY KEY CHECK (platform IN ('linkedin', 'reddit', 'x')),
  enabled           INTEGER NOT NULL DEFAULT 1,       -- used in drafts
  keep_house_style  INTEGER NOT NULL DEFAULT 1,       -- the house rules (no emoji, dashes, hashtags) win over this style
  description       TEXT NOT NULL DEFAULT '',         -- how they write, never what about
  style_words       TEXT NOT NULL DEFAULT '[]',       -- JSON string[]: connectors and fillers they use
  stats             TEXT NOT NULL DEFAULT '{}',       -- JSON StyleStats (measured here)
  samples           INTEGER NOT NULL DEFAULT 0,       -- English items the description was made from
  described_at      INTEGER,
  platform_read_at  INTEGER,                          -- last time their history was read from the platform
  updated_by        TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE TABLE style_samples (
  id           TEXT PRIMARY KEY,
  platform     TEXT NOT NULL CHECK (platform IN ('linkedin', 'reddit', 'x')),
  source       TEXT NOT NULL CHECK (source IN ('platform', 'pasted')),
  kind         TEXT NOT NULL CHECK (kind IN ('post', 'comment')),
  external_id  TEXT,                                  -- t1_ / t3_ / x:<id> when read from the platform
  text         TEXT NOT NULL,
  posted_at    INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_style_samples_ext ON style_samples (platform, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_style_samples ON style_samples (platform, posted_at);
`

// 8: news for a project (T05). The news topics it follows (suggested by AI,
// edited by the person), and the stories read from Google News for it, with
// the AI's relevance, why it matters and a post angle. A story is kept once
// per project (by its headline), whatever topic or outlet it came from.
export const SQL_008_NEWS = `
ALTER TABLE projects ADD COLUMN news_topics TEXT NOT NULL DEFAULT '[]';   -- JSON string[]

CREATE TABLE news_items (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  story_key     TEXT NOT NULL,                       -- the headline, normalised
  title         TEXT NOT NULL,
  outlet        TEXT NOT NULL DEFAULT '',
  link          TEXT NOT NULL,                       -- Google News link to the article
  published_at  INTEGER,
  coverage      INTEGER NOT NULL DEFAULT 1,          -- outlets covering the story (trending)
  topic         TEXT NOT NULL DEFAULT '',            -- the news topic that found it
  relevance     INTEGER,                             -- 0..100 from the AI ranking (NULL: not ranked)
  why           TEXT NOT NULL DEFAULT '',
  angle         TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'drafted', 'dismissed')),
  fetched_at    INTEGER NOT NULL,
  ranked_at     INTEGER
);
CREATE UNIQUE INDEX idx_news_story ON news_items (project_id, story_key);
CREATE INDEX idx_news_project ON news_items (project_id, published_at);
`

// T02: every found post is scored against the product (AI, in batches), and
// "Find new posts" can also ask the AI to search the web for posts.
export const SQL_009_MATCH = `
ALTER TABLE discovered_posts ADD COLUMN match_score INTEGER;               -- 0..100 (NULL: not scored yet)
ALTER TABLE discovered_posts ADD COLUMN match_why TEXT NOT NULL DEFAULT '';
ALTER TABLE discovered_posts ADD COLUMN matched_at INTEGER;
ALTER TABLE discovered_posts ADD COLUMN source TEXT NOT NULL DEFAULT 'search' CHECK (source IN ('search', 'web'));
CREATE INDEX idx_posts_match ON discovered_posts (project_id, match_score);
ALTER TABLE projects ADD COLUMN web_search INTEGER NOT NULL DEFAULT 1;      -- "Find new posts" also searches the web with AI
`

// T17: "AI match" as a third matching mode. matching_mode's CHECK allows only
// strict and high_recall (SQLite cannot change it in place), so AI match is a
// flag; matching_mode keeps high_recall underneath.
export const SQL_010_AI_MATCH = `
ALTER TABLE projects ADD COLUMN ai_match INTEGER NOT NULL DEFAULT 0;
`

// The post's own text from the platform (Reddit by ID), not the search card:
// later searches do not overwrite it, and it is not scored again.
export const SQL_011_FULL_TEXT = `
ALTER TABLE discovered_posts ADD COLUMN full_text INTEGER NOT NULL DEFAULT 0;
`
