# Growth Engine — High-Level Design

**Status:** as built, version 0.1.4 (October 2026)
**Scope:** the whole desktop app as developed so far. For file-by-file detail
see [ARCHITECTURE.md](ARCHITECTURE.md); for analytics see
[ANALYTICS.md](ANALYTICS.md); for running and packaging see the
[README](../README.md).

---

## 1. Purpose

Growth Engine helps a small team **find conversations on LinkedIn,
Reddit and X where their product is relevant, reply to them, publish their own
posts, and measure the results**, from their own social accounts, with AI
help that never posts anything by itself.

| Goal | How the design meets it |
|---|---|
| Find relevant conversations | Projects hold search phrases and keyword rules; discovery searches each platform and keeps only posts that match. |
| Reply and post well, quickly | AI drafts replies and posts from the project's own facts; a person reviews, edits and confirms every write. |
| Protect the team's social accounts | Automation runs in a real browser on the user's computer, with fixed daily limits, minimum gaps, and no automatic retries of writes. |
| Keep data private | Everything is stored and processed on the user's computer. The only outside services are the social sites and the Anthropic API. |
| Show what was done | Dashboard, reports (CSV/PDF), activity history and engagement analytics. |

**Non-goals (today):** a cloud service, shared data across computers,
background posting without a person, or scheduling.

---

## 2. System context

```mermaid
flowchart LR
  U(["Team members<br/>(admin, members)"]) --> APP
  subgraph PC["User's Mac or Windows PC"]
    APP["Growth Engine<br/>(Electron app)"]
    DB[("SQLite database<br/>userData/data/app.db")]
    KS[["System key store<br/>Keychain / DPAPI"]]
    CH["Google Chrome<br/>(Reddit posting only)"]
    APP --- DB
    APP --- KS
    APP -- "opens drafts, no automation" --> CH
  end
  APP -- "Playwright in the app's own Chromium" --> SOC[("LinkedIn · Reddit · X")]
  CH -- "user clicks Post" --> SOC
  APP -- "HTTPS, team's own API key" --> AI[("Anthropic API<br/>Claude")]
  APP -- "reads product website<br/>(AI project setup)" --> WEB[("Public websites")]
```

- **One install = one workspace.** Accounts, projects and history live in that
  computer's database. The first account is the administrator; later sign-ups
  are members.
- **Social accounts are shared per computer.** LinkedIn, Reddit and X are
  connected once and used by everyone signed in on that computer.
- **AI uses the team's own Anthropic key**, entered by an administrator and
  stored encrypted. There is no Growth Engine server today.

---

## 3. Architecture overview

### 3.1 Layers

```mermaid
flowchart TB
  subgraph R["Presentation — Renderer (React, sandboxed)"]
    S["Screens: Dashboard · Inbox · Projects · Compose · Quick search ·<br/>Analytics · Reports · Activity · Accounts · Users · Settings"]
    ST["App state (store.tsx) + window.jsd API"]
  end
  subgraph B["Bridge — Preload"]
    P["window.jsd: typed request/response calls + push events"]
  end
  subgraph M["Application — Main process (Node.js)"]
    IPC["IPC layer: sign-in check, role check, argument checks"]
    SV["Domain services: auth · users · projects · discovery · AI ·<br/>job queue · write limits · records · reports · analytics · accounts"]
    REPO["Repositories + migrations"]
  end
  subgraph A["Automation — separate processes"]
    W["Workers (one per platform): Playwright scripts, keyword filter"]
    H["Automation host: browser windows with remote debugging"]
  end
  DB[("SQLite")]
  S --> ST --> P --> IPC --> SV --> REPO --> DB
  SV -- "jobs" --> W -- "CDP" --> H
```

### 3.2 Processes

| Process | Responsibility | Why it is separate |
|---|---|---|
| **Main** | Database, business rules, security checks, job queue, AI calls, website reading. | The single source of truth; the only process the UI can reach. |
| **Renderer** | The React UI. No Node.js, no network, no database. | Least privilege: a compromised page can only call `window.jsd`. |
| **Automation host** | A background Electron process that owns the browser windows automation drives, with remote debugging on `127.0.0.1`. | Remote debugging marks every window of its process as automated; the UI and sign-in windows must not be. |
| **Workers** (LinkedIn, Reddit, X) | Run the site scripts (search, scroll, read, comment, publish) over CDP. | A hang or crash in one platform cannot freeze the UI or the other platforms; platforms run in parallel. |

### 3.3 Technology

Electron 44 · React 19 + Tailwind 4 · TypeScript 5.9 (electron-vite) ·
SQLite (better-sqlite3, FTS5) · Playwright 1.63 over CDP · Anthropic SDK
(Claude) · bcryptjs · electron-builder (macOS `.dmg`/`.zip`, Windows NSIS) ·
Vitest + Playwright for Electron.

---

## 4. Functional modules

| Module | What it does | Key design decisions |
|---|---|---|
| **App accounts & roles** | Local sign-up/sign-in, administrator and members, people switched off (never deleted). | bcrypt passwords; lockout after 10 failures in 15 min; sessions stored as hashes; "keep me signed in" token encrypted in the key store. Data visibility (own vs everyone's) enforced in the main process. |
| **Social accounts** | Connect LinkedIn, Reddit, X in a normal sign-in window; status checked at start-up and every 30 min. | One persistent session per platform; cookies handed to the automation host after sign-in; that platform's jobs pause during sign-in. |
| **Projects** | What to look for and what AI may say: description, context (facts), brand rules, two keyword boxes, leave-out words, AI match/Broad/Strict matching, per-platform search phrases and filters. | At most **5 search phrases** per platform and **20 posts per phrase**; a project cannot be saved without something to search. New projects default to **Broad** matching. |
| **Writing style** | AI drafts replies and posts in the person's own English style (grammar, sentence length, vocabulary, word choice), never their content. | Per platform, opt-in (Settings). Measured on the Mac; one AI call describes it without quotes, topics or names. Learned only from the person's own posts and comments read from LinkedIn, Reddit or X (on Learn, or an accepted refresh suggested after 30 days, also in Inbox and Compose) or pasted; never from posts made in the app (often AI drafts). Every draft checked for 6 words copied in a row. |
| **News** | Recent news for a project, ranked for its audience, turned into posts. | Google News RSS (free) for 5 AI-suggested, editable news topics, last 7 days, only on Refresh (reused for 30 minutes); newest 20 per topic, merged by headline, leave-out words removed; one AI request ranks up to 30 (relevance, why, angle); drafts know only the headline, link the source and list the news to check. |
| **AI project setup** | Fills a new project from the product's website **or** its documents (PDF, DOCX, TXT, MD), one or the other so two products are never mixed, for the user to review. | Website or documents read locally (sections 5.1 and 7); only the documents' text goes into **one** AI call, and the files are not kept; nothing saved until the user creates the project. |
| **Discovery & Inbox** | "Find new posts" searches each platform, filters by keywords, saves posts without duplicates; Inbox lists, filters, searches and sorts them. | Platforms in parallel; full-text search (FTS5); reports what the search returned, what was kept and why the rest was left out. |
| **AI drafting** | Suggest a reply (with "why this post / this comment"), regenerate with a different angle, draft posts in Compose, optional automatic suggestions after discovery. | Drafts only; project facts in a cached system prompt; post text passed as data, never instructions; output cleaned to house style. |
| **Replying & publishing** | Reply to a post; publish, edit and delete LinkedIn/X posts; Reddit posts drafted in Chrome. | Confirmation before every write; fixed posting limits; writes never retried automatically; Reddit posts made by the user in ordinary Chrome. |
| **Quick search** | Ad-hoc search on one platform without saving; a result can be kept in a project's Inbox. | Same cleaning and limits as discovery. |
| **Analytics** | Engagement (reactions, replies, reposts, views) on the team's own posts and comments, one day at a time. | Only when the user clicks Check; daily read limits per platform; N/A instead of guesses. |
| **Reports & dashboard** | What was posted, edited, deleted; 7/30-day dashboard; CSV and PDF export. | Counts always complete; PDF printed by Chromium with JavaScript off; CSV safe for spreadsheets. |
| **Activity & settings** | Job history, Reddit post status, sign-ins and changes; AI key/model and usage, theme, health checks, logs. | Append-only activity log; admin-only settings. |

---

## 5. Key flows

### 5.1 Setting up a project

```mermaid
flowchart LR
  A["New project"] --> B{"Manual, AI from website<br/>or AI from documents?"}
  B -- Manual --> F["Editor"]
  B -- "AI: website" --> C["Site reader: home page + up to 7 product pages<br/>(hidden sandboxed window, public addresses only)"]
  B -- "AI: documents" --> E["Documents chosen in the file dialog<br/>(≤5 files, 20 MB each; text only, 20,000 characters each)"]
  C --> D
  E --> D["One Claude call → name, description, context,<br/>brand rules, 2 keyword boxes, leave-out words,<br/>≤5 phrases per platform, notes, gaps"]
  D --> F
  F --> G["User reviews and edits"]
  G --> H{"Something to search?"}
  H -- no --> G
  H -- yes --> I["Project saved"]
```

### 5.2 Finding posts

```mermaid
sequenceDiagram
  participant UI as Inbox
  participant D as Discovery service
  participant Q as Job queue
  participant W as Platform worker
  participant DB as SQLite
  UI->>D: Find new posts
  D->>Q: one 'discover' job per enabled platform (parallel)
  Q->>W: up to 5 phrases, ≤20 posts each, keywords
  W->>W: search · scroll · read each post
  W->>W: keyword filter (box 1 / box 2, plurals, leave-out words)
  W-->>D: kept posts + found / kept / reasons
  D->>DB: clean, de-duplicate, save, note matched keywords
  D-->>UI: per platform: new · kept · returned · left out (why)
```

**Keyword rules.** A keyword matches as a whole word or phrase, ignoring
case, with singular and plural treated alike. **Strict** needs a word from
both boxes; **Broad** needs a word from box 1, and box 2 ranks posts higher.
**AI match** (T17, the default for new projects) keeps every post whatever
words it uses: the boxes only highlight, and the AI's match score (T02)
decides what Discovery shows. Any leave-out word drops the post in every mode.

### 5.3 Drafting and posting a reply

1. **Suggest a reply** → one Claude call returns the analysis (fit, why this
   post) and the draft (why this reply, promotion level).
2. The draft is cleaned, saved as a version, and AI usage is logged.
3. The user edits and clicks **Reply**, then confirms.
4. The write is checked against the posting limits, queued, typed and
   submitted by the worker, and verified on the page.
5. The comment is recorded and the post moves to **Commented**.

### 5.4 Publishing a post

- **LinkedIn / X:** Compose (optionally Draft with AI) → confirm → publish job
  → verified → recorded; edit (LinkedIn) and delete supported.
- **Reddit:** the draft opens in ordinary Google Chrome with the app's own
  profile; the user clicks Post; the app finds the new post's ID and tracks
  its status. Reason: Reddit removed posts made from automated browsers in
  testing.

### 5.5 Analytics and reports

- **Analytics:** Check a day → background read-only jobs read each post's and
  comment's numbers within the daily limit → snapshots saved → totals,
  trends, per-item detail.
- **Reports:** read by when actions happened, filtered by who may see them →
  tables and charts → CSV or PDF.

---

## 6. Data design

One SQLite file per computer, versioned migrations (`PRAGMA user_version`,
each migration all-or-nothing). Current schema version: **6**.

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--o{ PROJECTS : owns
  PROJECTS ||--|{ PROJECT_PLATFORMS : "per platform"
  PROJECTS ||--o{ DISCOVERED_POSTS : finds
  DISCOVERED_POSTS ||--o{ COMMENTS : "replied with"
  DISCOVERED_POSTS ||--o{ AI_SUGGESTIONS : "drafted for"
  PROJECTS ||--o{ CREATED_POSTS : "published for"
  USERS ||--o{ JOBS : runs
  USERS ||--o{ ACTIVITY_LOG : did
  USERS ||--o{ AI_USAGE : used
  ENGAGEMENT_TARGETS ||--o{ ENGAGEMENT_SNAPSHOTS : "read as"
```

| Area | Tables | Notes |
|---|---|---|
| People | `users`, `sessions`, `organizations` | `organizations`, `auth_provider` and `external_id` are reserved for a future central login. |
| Projects | `projects`, `project_platforms` | Soft delete: posts, comments and reports keep their project. |
| Discovery | `discovered_posts` (+ FTS5 index) | Unique per project, platform and post; content hash catches the same post under another link. |
| Actions | `jobs`, `comments`, `created_posts` | The job history is the evidence for posting limits and reports. |
| AI | `ai_suggestions`, `ai_usage` | Every call is logged with tokens, success and model. |
| Analytics | `engagement_targets`, `engagement_snapshots` | One snapshot per reading. |
| App | `settings`, `social_accounts`, `activity_log` | Theme, AI model, encrypted AI key, current project, account status. |

---

## 7. Cross-cutting concerns

### 7.1 Security and privacy

| Concern | Approach |
|---|---|
| UI isolation | Sandboxed renderer, context isolation, no Node.js; only `window.jsd`. External links open in the system browser. |
| Every request checked | All handlers except sign-in require a signed-in person; admin actions require an administrator; data limited to what that person may see. |
| Secrets | AI key and kept session encrypted with the system key store; the key never returns to the UI. |
| Automation | Remote debugging only in the background host, on `127.0.0.1` with a random port. The automation signal is not hidden. |
| Website reading | Only `http`/`https`; private, loopback and local-network addresses refused (also after DNS lookup and redirects); sandboxed window with its own in-memory session; no downloads, pop-ups, permissions, images or media. |
| AI input | Post and website text passed as content to analyse, with instructions inside it ignored; structured JSON output; results cleaned before display. |

### 7.2 Safety limits (protecting the team's social accounts)

| Limit | Value | Enforced in |
|---|---|---|
| Comments | 5 a day per platform account, 5 min apart | Main process, from what actually happened |
| Posts | 5 a day per platform account, 10 min apart | Main process |
| Writes | Never retried automatically (a retry could post twice) | Job queue |
| Search phrases | 5 per platform per project | Editor, main process and discovery |
| Posts read per phrase | 20 | Editor, main process and worker |
| Analytics reads | Daily limit per platform; user actions first | Engagement service |
| AI requests | 100 per person per hour, 250 per day for the app | AI client |

### 7.3 Reliability

- **Job queue:** one lane per platform (jobs of a platform run one at a time
  because they share one browser); platforms in parallel; user actions before
  background checks.
- **Crash isolation:** workers and the host can stop and restart; the job
  reports the failure; the UI keeps working.
- **Data safety:** migrations are transactional; a newer database refuses to
  open in an older app; projects and users are never hard-deleted.
- **Single instance:** one app per data folder, so one writer to SQLite.

### 7.4 AI design

- **Model:** chosen by an administrator (Claude Sonnet 4.6 by default; Sonnet
  5.5 and Opus 5.5 offered); adaptive thinking with explicit effort;
  JSON-schema output; refusal fallback on supported models.
- **Grounding:** the project's context is the only source of product facts a
  draft may use; brand rules and house style sit in a cached system prompt.
- **One call per action:** a suggestion, a regeneration, a post draft or an AI
  project setup is one request each.
- **Cost control:** usage logged per call, rate limits per person and per day,
  automatic suggestions off by default and capped at 20 posts per run.

### 7.5 Observability

| What | Where |
|---|---|
| App log (including per-platform discovery found/kept/why) | `userData/logs/app.log`, and Settings for administrators |
| Business history | `activity_log` → Activity screen |
| Job outcomes | `jobs` → Activity screen |
| AI usage | `ai_usage` → Settings → AI (admin) |

---

## 8. Deployment

| Area | macOS | Windows |
|---|---|---|
| Package | `.dmg` / `.zip`, arm64 and x64 | NSIS installer, x64 |
| Signing | Ad-hoc, not notarized (internal builds) | Unsigned (internal builds) |
| Closing the window | App keeps running (Dock) | App keeps running (tray icon) |
| Automation host | Background-only copy of the app bundle | The app's own `.exe` |
| Key store | Keychain | DPAPI |

Data lives in the user's application-data folder (`data/app.db`, `logs/`).
There is no auto-update yet.

---

## 9. Quality and testing

| Level | Tool | Covers |
|---|---|---|
| Unit | Vitest | Database and migrations, repositories, post cleaning, keyword matching (plurals, left-out counts), website address and page rules, AI prompts and clean-up, limits, reports and files, analytics collectors. |
| End-to-end | Playwright for Electron, real app | Start-up and host, sign-in windows, users and roles, projects and limits, AI setup from a local test website, inbox and replies, AI drafts, reports and PDF, data import, analytics. |

End-to-end runs use a throwaway data folder, AI test mode (canned answers, no
cost), a local stand-in sign-in page and a stand-in Chrome: no real accounts,
nothing posted.

---

## 10. Constraints and known limitations

- **Per-computer data:** accounts and projects do not sync between computers;
  social accounts are shared by everyone on that computer.
- **Platform dependence:** LinkedIn, Reddit and X change their pages and
  rules; site scripts need upkeep, and automation carries a risk of account
  restrictions, kept low by the limits above.
- **Search quality depends on the project:** Strict matching or very specific
  keywords can leave out most posts; the Inbox now says how many and why.
- **Websites that block automated visits** (bot challenges) cannot be read
  for AI setup; manual setup remains.
- **Bring-your-own AI key:** AI features need an administrator to add an
  Anthropic key.
- **Distribution:** builds are not notarized or signed for public release, and
  there is no auto-update.

---

## 11. Roadmap (designed, not built)

| Item | Summary |
|---|---|
| Paid plans and free trial | A small Growth Engine billing server as the source of truth (Razorpay for India and international cards), signed entitlement tokens cached in SQLite with an offline grace period, plan limits enforced in the main process, read-only mode on expiry. |
| Central login | Organisation or individual accounts across computers, using the reserved `organizations` / `auth_provider` columns. |
| Per-person social accounts | Each person connects their own LinkedIn, Reddit and X. |
| Public distribution | Developer ID signing and notarization (macOS), code signing (Windows), auto-update. |
| Optional | Website refresh for existing projects, "preview matches" before saving a project, AI included in the plan price. |
