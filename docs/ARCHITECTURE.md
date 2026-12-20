# Growth Engine — Architecture

How the app is built: what each file does, how the parts talk to each other,
and how data moves through the system. For running, testing and packaging,
see the [README](../README.md).

---

## 1. What the app does

Growth Engine is a desktop app (macOS and Windows) that helps a team
find conversations on **LinkedIn, Reddit and X**, draft replies with AI, post
replies and new posts from their own accounts, and report on what was done.

Everything runs **locally on the user's computer**:

- The UI is a React app inside an Electron window.
- Data is stored in a local SQLite database (one per computer).
- Social media automation runs in the app's own Chromium (Electron), driven by
  Playwright, with one saved login session per platform.
- The only outside services are the social sites themselves and the Anthropic
  API (Claude) for AI drafts.

**Tech stack**

| Layer | Technology |
|---|---|
| Desktop shell | Electron 44 |
| UI | React 19, Tailwind CSS 4, lucide-react icons |
| Build | electron-vite (Vite 7), TypeScript 5.9 |
| Database | SQLite via better-sqlite3 (synchronous), FTS5 full-text search |
| Browser automation | Playwright 1.63 over the Chrome DevTools Protocol (CDP) |
| AI | Anthropic SDK (`@anthropic-ai/sdk`), Claude models |
| Passwords | bcryptjs |
| Packaging | electron-builder (`.dmg`/`.zip` for macOS, NSIS `.exe` for Windows) |
| Tests | Vitest (unit), Playwright for Electron (end-to-end) |

---

## 2. The big picture

The app is made of **four kinds of processes**. Keeping them apart is a
deliberate design choice (see §2.2).

```mermaid
flowchart LR
  subgraph App["App process (Electron main)"]
    UI["Renderer: React UI<br/>src/renderer"]
    PRE["Preload bridge<br/>window.jsd"]
    MAIN["Main process<br/>src/main: IPC, services, SQLite"]
    UI -- "window.jsd.* calls" --> PRE
    PRE -- "ipcRenderer.invoke" --> MAIN
    MAIN -- "events (push)" --> PRE --> UI
  end
  subgraph Workers["Automation workers (utilityProcess, one per platform)"]
    WL["LinkedIn worker"]
    WR["Reddit worker"]
    WX["X worker"]
  end
  subgraph Host["Automation host (2nd Electron process, background)"]
    HW["Hidden/visible browser windows<br/>one session per platform<br/>remote debugging (CDP) on 127.0.0.1"]
  end
  MAIN -- "job requests" --> Workers
  Workers -- "window/cookie requests (relayed by main)" --> MAIN
  MAIN -- "host requests" --> Host
  Workers -- "Playwright over CDP" --> HW
  HW -- "HTTPS" --> SITES[("LinkedIn / Reddit / X")]
  MAIN -- "HTTPS" --> CLAUDE[("Anthropic API")]
  MAIN -- "spawn, no automation" --> CHROME["Google Chrome<br/>(Reddit posting only)"]
  MAIN --- DB[("SQLite<br/>userData/data/app.db")]
```

### 2.1 The processes

| Process | Started by | Code | Responsibility |
|---|---|---|---|
| **Main process** | The OS (the app itself) | `src/main/**` | Owns the database, all business logic, the job queue, AI calls, and every security check. The only process the UI talks to. |
| **Renderer** | Main process (`BrowserWindow`) | `src/renderer/**` | The React UI. Sandboxed: no Node.js access, no direct database or network access. |
| **Automation host** | Main process (`automation-host.ts`) | `src/main/host.ts` + `automation/electron/electron-mode.js` | A second, background Electron process (no Dock or taskbar icon). Owns the browser windows that automation drives, with remote debugging turned on. |
| **Automation workers** | Main process (`workers.ts`), one per platform | `automation/worker/**` + `automation/vendor/browser.js` | Run Playwright scripts (search, scroll, comment, publish) against the host's windows over CDP. |

### 2.2 Why separate processes

- **The UI window is never "automated".** Turning on Chromium remote
  debugging marks every window of that process as automated
  (`navigator.webdriver = true`). Only the background host turns it on, so
  the app window and the sign-in windows stay normal.
- **A crash or hang in automation cannot freeze the UI.** Workers and the host
  can stop and restart; jobs report the failure.
- **One worker per platform** means LinkedIn, Reddit and X jobs run in
  parallel, while jobs for the same platform run one at a time.

---

## 3. Folder layout

```
growth-engine/
├── src/
│   ├── main/            Main process (TypeScript): entry, IPC, services, database
│   │   ├── db/            SQLite: connection, migrations, schema, repositories
│   │   └── services/      Business logic (auth, discovery, AI, jobs, reports, ...)
│   ├── preload/         The bridge that exposes window.jsd to the UI
│   ├── renderer/        React UI (screens, components, state)
│   └── shared/          Types and pure functions used by main, preload and UI
├── automation/          Browser automation (plain JavaScript, shipped unbundled)
│   ├── electron/          Sessions and windows inside Electron (host side)
│   ├── worker/            The automation worker (one per platform)
│   └── vendor/            Playwright scripts for each site, keyword filter
├── scripts/             Helper scripts for npm commands
├── test/                Unit tests (Vitest) and end-to-end tests (Playwright)
├── build/               Packaging resources (macOS entitlements)
├── electron-builder.yml Packaging configuration (macOS and Windows)
└── electron.vite.config.ts  Build configuration (main, preload, renderer)
```

---

## 4. Frontend components (`src/renderer/src`)

The UI is a single-page React app. There is no router: `App.tsx` keeps the
current screen in state and shows it. All data comes from the main process
through `window.jsd` (see §6).

### 4.1 Entry, shell and state

| File | Location | Purpose | Functionality |
|---|---|---|---|
| `index.html` | `src/renderer/` | HTML page | Loads the React bundle. |
| `main.tsx` | `src/renderer/src/` | React entry point | Mounts `<App>` inside `<StoreProvider>`. |
| `App.tsx` | `src/renderer/src/` | App shell and screen switch | Shows the sign-in/sign-up screen until someone is signed in, then the sidebar (project switcher, navigation, account status, theme, user and sign-out) and the current screen. Screens stay mounted and are hidden when not shown (so they keep their state), each inside its own `ErrorBoundary`. Below 1180 px the sidebar becomes an icon rail. |
| `store.tsx` | `src/renderer/src/lib/` | Global UI state (React context) | Holds who is signed in, projects and the current project, account states, jobs, Reddit posts, logs, AI status, theme and the active sign-in window. Loads data once someone signs in and subscribes to the main process's push events to stay current. |
| `format.ts` | `src/renderer/src/lib/` | Formatting helpers | Relative times ("5 min ago"), dates, durations, readable error messages for failed jobs. |
| `platform.ts` | `src/renderer/src/lib/` | System wording | Detects macOS or Windows from the user agent; gives "this Mac"/"this PC", "Finder"/"File Explorer", etc. |
| `styles.css` | `src/renderer/src/` | Global styles | Tailwind import, drag regions for the window, text selection rules. |

### 4.2 Screens (`src/renderer/src/screens`)

| File | Screen | Purpose and functionality |
|---|---|---|
| `AuthScreens.tsx` | Sign in / Sign up | Tabs for both. On a computer with no accounts it opens on Sign up and the first account becomes the administrator; later sign-ups become members. Sign in with email and password, "keep me signed in". |
| `Dashboard.tsx` | Dashboard | Last 7 or 30 days for one project or all: comments, posts, posts found, AI drafts used/edited, change vs. the previous period, daily chart, per-platform and per-project bars, what is waiting, latest actions. |
| `Inbox.tsx` | Inbox | The current project's discovered posts. **Find new posts** runs discovery; full-text search, platform/status/time/AI filters with counts, sorting, paging. Renders a `PostCard` per post. |
| `Projects.tsx` | Projects | Create, edit, delete projects: name, description, context and brand rules (the only facts AI may use), keyword groups, exclusions, matching mode, automatic AI suggestions, and per platform: on/off, search phrases, filters. |
| `Compose.tsx` | Compose | Write a new post for a project. **Draft with AI** (via `AiDraftPanel`). LinkedIn and X: publish, edit, delete. Reddit: opens the draft in Chrome (via `RedditPostCard`). |
| `Discover.tsx` | Quick search | Search one platform without saving the results (same cleaning as the inbox). |
| `Analytics.tsx` | Analytics | Engagement on our own published posts and comments: filters, tiles, engagement and views gained per day, breakdowns, and each item with its trend, readings and **Refresh now** (see [ANALYTICS.md](ANALYTICS.md)). |
| `Reports.tsx` | Reports | Actions in a date range by when they happened, with filters; counts by platform, project, person and day; save as CSV or PDF. |
| `Activity.tsx` | Activity | Every job (newest first, with errors and links), all Reddit posts with their live status, and the history log (sign-ins, users, projects, discovery runs, settings). |
| `Accounts.tsx` | Accounts | Connect, check and sign out of LinkedIn, Reddit and X. Shows the sign-in window's progress ("Signed in… closing the window"). |
| `Users.tsx` | Users (administrators) | Add people, change role, switch off/on, set a new password. People are never deleted. |
| `Settings.tsx` | Settings | Own account and password, appearance, AI status (administrators: model, API key, test, usage), app version, Chrome location, health check per platform, site diagnostics, data folder and log. |

### 4.3 Reusable components (`src/renderer/src/components`)

| File | Purpose | Functionality |
|---|---|---|
| `ui.tsx` | Small UI kit | `Button`, `Card`, `PageHeader`, `Field`, `Input`, `Textarea`, `Select`, `Segmented`, `Badge`, `Notice`, `PlatformMark`, `EmptyState`, `cx` (class joiner). Tailwind-based, light and dark. |
| `PostCard.tsx` | One discovered post | Author, headline, posted/found times, cleaned text with See more/See less, engagement counts ("—" when unknown, never 0), matched keywords, **Open** link, and the `ReplyPanel`. |
| `ReplyPanel.tsx` | Reply area of a post | AI suggestion with **Why this post?**, **Why this comment?**, versions and **Regenerate** (angle, mention level); or a hand-written reply. **Reply** asks for confirmation, then posts. After a successful reply the composer closes ("You replied", **Write another reply**) and the same text cannot be posted twice. |
| `AiDraftPanel.tsx` | AI draft for Compose | Brief, points, link, mention level, length → editable draft plus claims to check. Publishes nothing. |
| `RedditPostCard.tsx` | A Reddit draft/post | Status badge (draft open, submitted, live, removed, not confirmed), copy title/body, "I've posted", paste link, recheck. |
| `AnalyticsCharts.tsx` | Analytics charts | Stacked day columns, trend lines with a crosshair, sparklines, stacked breakdown bars, legend and hover readout; fixed colours per metric. |
| `ReportParts.tsx` | Report building blocks | Number tiles, trends, count tables, SVG day chart and bars (no chart library), expandable action rows. Shared by Dashboard and Reports. |
| `ProjectSwitcher.tsx` | Project picker | Chooses the project the Inbox and Compose work in. |
| `ThemeControl.tsx` | Light/dark/system | Segmented control (Settings) and cycle button (sidebar, sign-in page). |
| `ErrorBoundary.tsx` | Crash guard | If one screen fails to render, it shows the error and a way back; other screens keep working. |

---

## 5. Shared code (`src/shared`)

Used by the main process, the preload and the UI, so all three agree.

| File | Purpose | Functionality |
|---|---|---|
| `types.ts` | Type definitions | Platforms, users and roles, projects, posts, jobs, AI suggestions, reports, settings, and constants (`PLATFORMS`, `PLATFORM_LABEL`, `WRITE_KINDS`, `ANGLES`, `AI_MODELS`, ...). |
| `ipc.ts` | The IPC contract | Channel names (`IPC`), push event names (`EVENTS`) and the `JsdApi` interface: the exact shape of `window.jsd`. |
| `normalize.ts` | Post cleaning (pure functions) | Turns raw discovery output into clean posts: strips LinkedIn/Reddit page chrome, parses counts and relative times ("16h"), builds a stable post ID (`canonicalPost`, e.g. `li:ugcPost:<id>`), a content hash for duplicates, and keyword matches. |
| `report-labels.ts` | Report wording | Labels, plurals and date helpers so the Reports screen, the dashboard and the exported files say the same thing. |
| `platform.ts` | System wording | "this Mac"/"this PC", "macOS"/"Windows", key store name, file manager name. |

---

## 6. The bridge: preload (`src/preload`)

| File | Purpose | Functionality |
|---|---|---|
| `index.ts` | The only door between UI and app | Uses Electron's `contextBridge` to expose `window.jsd`, an object of async functions grouped by area: `auth`, `users`, `accounts`, `projects`, `posts`, `jobs`, `activity`, `ai`, `reports`, `reddit`, `system`, plus `on(event, callback)` for push events. Each function is one `ipcRenderer.invoke(channel, ...args)`. |
| `api.d.ts` | Typing | Declares `window.jsd: JsdApi` for the UI's TypeScript. |

The renderer runs with `contextIsolation: true`, `sandbox: true` and
`nodeIntegration: false`: it can only do what `window.jsd` offers.

---

## 7. Backend components (`src/main`)

### 7.1 Entry and wiring

| File | Purpose | Functionality |
|---|---|---|
| `index.ts` | Entry point | The same bundle runs as the **app** (`runApp`) or, with `JSD_AUTOMATION_HOST=1`, as the **automation host** (`runHost`). |
| `app.ts` | App lifecycle | Single-instance lock; opens the database (quits with a message if it cannot); restores a kept session; starts records, IPC, the window, the tray (Windows), the Reddit post tracker and the automation host; reloads a crashed page (at most 3 times in 5 minutes); keeps the computer from suspending the app while jobs run; shuts everything down in order on quit (workers, host, then database last). Closing the window keeps the app running (Dock on macOS, tray on Windows). |
| `ipc.ts` | All IPC handlers | Registers one handler per channel. Every handler except sign-in runs through `handle()`, which calls `requireUser()`, so nothing works without a signed-in person. Checks arguments, limits data to what the person may see, and forwards service events to the window as push events. |
| `host.ts` | Automation host process | Background Electron process: no Dock icon, its own data folder, remote debugging on. Answers the main process's requests (open/close windows, cookies, fetch, sessions) through `electron-mode.js`. |
| `reused.ts` | Loader for `automation/` | Locates `automation/` (inside or outside the app archive) and loads `electron-mode.js` and `relevance.js` with TypeScript types. |

### 7.2 Services (`src/main/services`)

| File | Purpose | Functionality |
|---|---|---|
| `auth.ts` | App sign-in | Local accounts: bcrypt passwords (cost 12), sign up (first account = administrator, later = member), sign in with lockout after 10 failures in 15 minutes, sessions (12 h, or 30 days with "keep me signed in", token encrypted with the system key store), `requireUser`/`requireAdmin`, password change. |
| `users.ts` | User management | Administrators list, add, edit, switch off and reset passwords. Keeps at least one active administrator. |
| `projects.ts` | Projects | Validates and cleans project input; access (owners see theirs, administrators see all); builds each platform's discovery configuration (search phrases, keyword groups, exclusions, filters). |
| `discovery.ts` | Find new posts | For each enabled platform with search phrases, queues a `discover` job (platforms in parallel), cleans results (`normalize.ts`), records keyword matches, saves without duplicates, fetches Reddit counts and exact times, starts automatic AI suggestions if on, logs the run. |
| `job-queue.ts` | Job queue | One lane per platform (one job at a time per platform, platforms in parallel). User actions go before background checks. Writes (comment, publish, edit, delete) keep a 10-second gap per platform and are never retried automatically. Every job and its result is saved in `jobs`. |
| `workers.ts` | Worker processes | Starts one automation worker per platform as an Electron `utilityProcess`, sends job requests, relays the worker's window/cookie requests to the automation host, forwards worker logs. |
| `automation-host.ts` | Host process control | Starts the host (on macOS from a background-only copy of the app bundle so it has no Dock icon), sends it requests, copies sign-in sessions to it, stops it on quit. |
| `accounts.ts` | Social accounts | Connection status per platform (checked at start and every 30 minutes), the sign-in window flow (pauses that platform's jobs, opens the window, hands the session to the host when it closes), sign out. |
| `records.ts` | Records for reports | Listens to finished jobs and records comments (with post and project), and LinkedIn/X posts published, edited and deleted. |
| `reddit-posts.ts` | Reddit posting via Chrome | Reddit filters automated posts, so drafts open in normal Google Chrome; detects the new post ID (Chrome History, "I've posted", or a pasted link), then confirms the status with Reddit itself and re-checks later. |
| `chrome.ts` | Google Chrome | Finds Chrome (macOS: NSWorkspace, `/Applications`; Windows: registry, install folders), launches it with the app's own profile, quits it gracefully, reads a copy of its History. |
| `engagement.ts` | Analytics collection | Scheduler: per platform, finds older comments' IDs and checks what is due, as background read-only jobs within daily limits (Settings → Analytics); Refresh now. |
| `analytics.ts` | Analytics data | Totals, groups, engagement gained per day and the item list, with Reports' visibility rules. |
| `reports.ts` | Reports and dashboard | Who sees what (members: their own; administrators: everyone or one person), filters, counts, rows (up to a limit). |
| `report-files.ts` | Report files | CSV (Excel-safe) and the HTML page that becomes the PDF. No Electron, so it is unit-tested directly. |
| `report-export.ts` | Saving reports | Save dialog; PDF printed by Chromium from the HTML page in a hidden window with JavaScript off. |
| `appearance.ts` | Light/dark mode | Applies and saves the theme; window background colour before the page paints. |
| `logger.ts` | App log | Ring buffer for the UI plus a log file in `<userData>/logs`. |
| `events.ts` | Change signals | Shared event emitters (for example "posts of project X changed") so services do not import each other. |
| `tray.ts` | Windows tray icon | Notification-area icon to reopen or quit the app while its window is closed. |

### 7.3 AI (`src/main/services/ai`)

| File | Purpose | Functionality |
|---|---|---|
| `config.ts` | AI settings | API key (Settings, encrypted with the system key store, else `ANTHROPIC_API_KEY`), model choice, status shown to users. |
| `client.ts` | Anthropic client | One function for all AI calls: rate limits (100 requests per person per hour, 250 per app per day), structured JSON output by schema, prompt caching of the system prompt, server-side fallback on Claude 5.5 models, error mapping, usage logging (`ai_usage`). |
| `prompts.ts` | Prompts and schemas | The per-project system prompt (house style, promotion rules, project facts), the user prompts (analyse a post, regenerate with an angle, draft a post) and their JSON schemas. |
| `drafter.ts` | AI features | `suggestReply` (**one call** returns Why this post?, the draft and Why this comment?), `regenerateReply` (new version with the next/chosen angle), `replyVersions`, `draftPost` (Compose), `autoSuggest` (background, up to 20 new posts, two at a time). |
| `text.ts` | Output clean-up | Removes dashes, emojis and arrows; trims X replies to 280 characters at a sentence end; corrects the "mentions the project" label. |
| `fake.ts` | Test mode | Canned answers in the right shape (`JSD_AI_FAKE=1`), no API calls. |

### 7.4 Database (`src/main/db`)

| File | Purpose | Functionality |
|---|---|---|
| `index.ts` | Open/close | Opens `<userData>/data/app.db` at start (with a backup before migrating), closes it last on quit. |
| `database.ts` | Connection | better-sqlite3 connection settings (WAL mode, foreign keys), statement cache, JSON column helpers. No Electron, so unit tests use it directly. |
| `migrations.ts` | Migrations | Versioned schema changes (`PRAGMA user_version`); each migration is one transaction. |
| `schema.ts` | SQL | The SQL for each migration. |
| `legacy-import.ts` | One-time import | Imports the JSON files used before SQLite. |
| `repos/*.ts` | Repositories | One file per area, each a set of SQL functions: `users` (users, sessions), `projects`, `posts` (discovered posts, comments, inbox queries with FTS), `ai` (suggestions, usage), `jobs`, `accounts`, `activity`, `created-posts` (LinkedIn/X posts made by the app), `reddit-posts`, `reports`, `settings`. |

**Tables**

| Table | Holds |
|---|---|
| `users`, `sessions` | App accounts (role admin/member, active flag) and sign-in sessions (only the token's hash). |
| `organizations` | Reserved for a future central login. |
| `projects`, `project_platforms` | Projects and their per-platform search settings. |
| `discovered_posts` (+ `discovered_posts_fts`) | The inbox: found posts, cleaned text, counts, keyword matches, status (new / commented / dismissed). Full-text index for search. |
| `comments` | Replies posted (or failed) on discovered posts, with the AI suggestion used and whether it was edited. |
| `ai_suggestions`, `ai_usage` | Every AI draft version; every AI request's tokens and outcome (no text). |
| `created_posts` | LinkedIn and X posts marked posted (earlier: published by the app) and Reddit posts made in Chrome, with status. |
| `engagement_targets`, `engagement_snapshots` | Each tracked post/comment with its latest numbers and next check; every reading that changed. `comments` also keeps each comment's own ID and link. |
| `jobs` | Every automation job: kind, platform, arguments, status, timing, result or error. |
| `social_accounts` | Last known connection state per platform. |
| `activity_log` | Append-only history: sign-ins, users, projects, discovery runs, settings. |
| `settings` | App settings (theme, AI key and model, ...), one JSON value per key. |

---

## 8. Automation layer (`automation/`)

Plain JavaScript, loaded at runtime (not bundled), originally from an earlier
proof of concept (POC). Every change from the POC is listed in `automation/SOURCE.md`.

| File | Runs in | Purpose and functionality |
|---|---|---|
| `electron/electron-mode.js` | Host (and app, for sign-in windows) | One persistent session per platform (`persist:jg-<platform>`); opens hidden windows for jobs (visible for LinkedIn discovery while testing); the sign-in window, which detects a real login (cookie appeared, left the login pages, the site confirms the session) and closes itself; cookie import/export between app and host; HTTP with the platform's session; permissions. |
| `worker/index.js` | Worker | Worker entry: message loop, one job at a time, log forwarding, makes Playwright's "launch Chrome" return the Electron browser. |
| `worker/electron-adapter.js` | Worker | Gives Playwright a browser/context backed by the host's windows (pages are created by asking the host, then attached over CDP), cookies and HTTP through the platform's Electron session. |
| `worker/commands.js` | Worker | The commands a worker accepts: `status`, `discover`, `comment`, `publish`, `editPost`, `deletePost`, `verifyRedditPost`, `redditCounts`, `findRedditPost`, `healthCheck`, `diagnostics`. Turns results into the app's shape. |
| `worker/reddit-session.js` | Worker | Reddit login checks used before Reddit jobs. |
| `vendor/browser.js` | Worker | The Playwright scripts for each site: searching with scroll passes, reading posts (X from its own data, LinkedIn links from the page data rather than per-post menus), commenting with verification, publishing/editing/deleting posts. |
| `vendor/engagement.js` | Worker | Analytics: reads engagement on our posts and comments per platform, and finds our comments without an ID among our account's comments on the post (exact text first; also when edited on the site). |
| `vendor/relevance.js` | Worker and main | Keyword matching (strict or broad) used to keep only relevant posts. |

---

## 9. How the frontend and backend communicate

### 9.1 Requests: UI → main (request/response)

```mermaid
sequenceDiagram
  participant UI as React screen
  participant P as Preload (window.jsd)
  participant M as Main: ipc.ts handler
  participant S as Service / repository
  participant DB as SQLite
  UI->>P: window.jsd.posts.query({...})
  P->>M: ipcRenderer.invoke('posts:query', ...)
  M->>M: requireUser() + check access
  M->>S: queryPosts(user, ...)
  S->>DB: SQL
  DB-->>S: rows
  S-->>M: result
  M-->>P: { ok: true, value } or { ok: false, error }
  P-->>UI: Promise resolves
```

- Every call returns a promise. Most return `Result<T>`:
  `{ ok: true, value }` or `{ ok: false, error, code }`, so the UI shows
  a clear message instead of crashing.
- The main process never trusts the UI: arguments are checked, and data is
  filtered by the signed-in person's role.

**Channel groups** (defined in `src/shared/ipc.ts`):

| Group | Examples | Handled by |
|---|---|---|
| `auth:*` | state, signUp, signIn, signOut, changePassword | `auth.ts` |
| `users:*` | list, create, update, resetPassword | `users.ts` |
| `accounts:*` | list, refresh, signIn, signInFinish, signOut | `accounts.ts` |
| `projects:*` | list, create, update, delete, current, setCurrent | `projects.ts` |
| `posts:*`, `discovery:run` | query, setStatus, comment; run discovery | `posts` repo, `job-queue.ts`, `discovery.ts` |
| `ai:*` | status, save, test, suggest, regenerate, versions, draftPost | `ai/*` |
| `reports:*`, `dashboard:get` | get, export | `reports.ts`, `report-export.ts` |
| `jobs:*`, `activity:list` | run (allowed kinds only), list, cancel | `job-queue.ts`, `activity` repo |
| `analytics:*` | get, item, refresh, settings, saveSettings | `analytics.ts`, `engagement.ts` |
| `reddit:*` | list, openDraft, markPosted, cancel, submitUrl, recheck | `reddit-posts.ts` |
| `system:*` | confirm, openExternal, copy, info, logs, theme, showFile, revealData | `ipc.ts`, `appearance.ts`, `logger.ts` |

### 9.2 Push events: main → UI

The main process pushes changes so the UI never needs to poll. The store
(`store.tsx`) subscribes with `window.jsd.on(...)`.

| Event | Sent when | UI reaction |
|---|---|---|
| `event:auth` | Someone signs in or out, or their details change | Switches between auth screen and app |
| `event:accounts` | A platform's connection state changes | Sidebar dots, Accounts screen |
| `event:signIn` | Sign-in window opened / login detected / closed | Accounts notice |
| `event:jobs` | A job is queued, starts or finishes | Activity, busy states |
| `event:posts` | A project's inbox changed (discovery, comment, AI) | Inbox reloads |
| `event:projects` | Projects list changed | Project switcher, Projects |
| `event:reddit` | A Reddit post's status changed | Compose, Activity |
| `event:analytics` | Tracked items or their numbers changed | Analytics reloads |
| `event:log` | A new log line | Settings → Logs |

Events are only sent while someone is signed in.

### 9.3 Main ↔ workers ↔ host

```mermaid
sequenceDiagram
  participant Q as Main: job-queue.ts
  participant W as Worker (utilityProcess)
  participant M as Main: workers.ts
  participant H as Automation host
  participant B as Browser window (in host)
  Q->>W: { type: 'request', cmd: 'discover', args }
  W->>M: { type: 'electron-req', op: 'open' }
  M->>H: host request 'handle' (open window)
  H-->>M: window ready
  M-->>W: { type: 'electron-res' }
  W->>B: Playwright over CDP (navigate, scroll, read)
  B-->>W: page data
  W-->>Q: { type: 'response', ok, value }
```

- **Main → worker:** `postMessage` with a command and arguments; the worker
  answers with one response per request.
- **Worker → host:** the worker cannot create windows in Electron through
  Playwright, so it asks the main process, which relays to the host
  (`open`, `close`, `cookies`, `fetch`, ...). The worker then attaches to the
  new window over CDP on `127.0.0.1` and drives it with Playwright.
- **Sessions:** the user signs in inside the app process; when the sign-in
  window closes, its cookies are copied to the host, which keeps its own copy.

---

## 10. How data flows through the app

### 10.1 Signing in to the app

1. On start, `app.ts` opens the database and `auth.restoreSession()` resumes a
   kept session (if any).
2. The UI asks `auth:state`. With no user signed in it shows `AuthScreen`.
3. Sign up / sign in → `auth.ts` checks the password (bcrypt), creates a
   session, sends `event:auth`. The store loads projects, accounts, jobs and
   AI status.

### 10.2 Connecting LinkedIn, Reddit or X

1. Accounts → **Connect** → `accounts:signIn`.
2. `accounts.ts` pauses that platform's jobs and opens a normal sign-in
   window with the platform's session (`electron-mode.js`).
3. When the login is confirmed, the window says so and closes itself; the
   cookies are copied to the automation host; jobs resume; the status
   becomes **Connected**.

### 10.3 Finding posts ("Find new posts")

```mermaid
flowchart TD
  A["Inbox: Find new posts"] --> B["discovery:run → discovery.ts"]
  B --> C["One 'discover' job per platform (in parallel)"]
  C --> D["Worker: browser.js searches each phrase,<br/>scrolls, reads posts"]
  D --> E["normalize.ts: clean text, counts, times,<br/>stable post ID, content hash"]
  E --> F["Keyword matching (relevance.js)"]
  F --> G["posts repo: save, skip duplicates"]
  G --> H["Reddit: counts and exact times by ID"]
  G --> I["Optional: automatic AI suggestions"]
  G --> J["event:posts → Inbox reloads"]
```

### 10.4 AI reply suggestion

1. **Suggest a reply** or **Why this post?** → `ai:suggest`.
2. `drafter.ts` builds the prompts (`prompts.ts`) and makes **one** call
   (`client.ts`) that returns the post analysis, the draft and the reasoning.
3. The result is cleaned (`text.ts`), saved as a version (`ai_suggestions`),
   and usage is logged (`ai_usage`).
4. **Regenerate** makes one more call for a new version with a different angle.

### 10.5 Posting a reply

1. **Reply** → confirmation dialog → `posts:comment`.
2. `ipc.ts` queues a `comment` job; `job-queue.ts` keeps the write gap.
3. The worker opens the post, types the reply, submits it and checks that it
   appears on the page.
4. `records.ts` records the comment (`comments`), the post becomes
   **Commented**, `event:posts` updates the card ("You replied").

### 10.6 Publishing a post

- **LinkedIn / X:** the app does not publish (T13). Compose → **Copy & open**
  copies the post and opens the site's post box (`linkedin.com/feed/?shareActive=true`;
  `x.com/intent/post?text=…`) → the person publishes → `compose:markPosted`
  saves it in `created_posts` (with the post's link, if given, for analytics).
  `publish` is no longer a job the window may start; edit and delete of posts
  published earlier by the app remain.
- **Reddit:** Compose → `reddit:openDraft` → `reddit-posts.ts` opens Google
  Chrome (no automation) at the submit page with the draft → the user posts →
  the app finds the post ID and confirms the status with Reddit.

### 10.7 Reports and dashboard

`reports:get` / `dashboard:get` → `reports.ts` applies who-may-see-what →
`repos/reports.ts` reads actions by when they happened → the UI draws tables
and charts (`ReportParts.tsx`). **Export** → `report-files.ts` builds CSV or
HTML → `report-export.ts` saves the CSV or prints the HTML to PDF.

---

## 11. Security and access control

| Concern | How it is handled |
|---|---|
| UI isolation | Sandboxed renderer, context isolation, no Node.js; only `window.jsd`. Links open in the system browser; the window cannot navigate away. |
| Every request checked | All IPC handlers (except sign-in) require a signed-in person; administrators-only actions call `requireAdmin()`. |
| Data visibility | Members see their own projects, jobs and reports; administrators see everyone's. Enforced in the main process. |
| Passwords | bcrypt; one generic error for wrong email or password; lockout after 10 failures. |
| Secrets | AI key and kept session encrypted with the system key store (macOS Keychain, Windows data protection); the window never receives the key back. |
| Writes to social sites | Always after a confirmation; never retried automatically; minimum gap between writes per platform. |
| AI | Drafts only; nothing is posted without the person. Post text is passed as data, with instructions inside it ignored. |
| Automation | Remote debugging only in the background host, on `127.0.0.1`, random port. |

---

## 12. macOS and Windows

The same code runs on both. The differences:

| Area | macOS | Windows |
|---|---|---|
| Window | Inset title bar with traffic lights | Standard frame |
| Window closed | App keeps running (Dock) | App keeps running (tray icon, `tray.ts`) |
| Automation host | Background-only copy of the app bundle (no Dock icon) | The app's own `.exe` |
| Key store | Keychain | Windows data protection (DPAPI) |
| Chrome (Reddit) | Found via NSWorkspace; quit like Cmd+Q | Found via registry/install folders; closed via its windows |
| Package | `npm run dist:mac` → `.dmg`, `.zip` | `npm run dist:win` → NSIS installer |

Wording ("this Mac"/"this PC") comes from `src/shared/platform.ts`.

---

## 13. Tests

| Location | Kind | Covers |
|---|---|---|
| `test/unit/*.test.ts` | Vitest | Database and migrations, repositories, post cleaning, AI prompts and text clean-up, reports and files, X counts, LinkedIn permalink parsing. |
| `test/e2e.mjs` | Playwright (real app) | Start-up, host, refusals while signed out, sign-in window (including auto-close), Reddit draft flow with a stand-in Chrome, theme. |
| `test/e2e-users-projects.mjs` | Playwright | Sign up/in, roles, projects, inbox, filters, replies, discovery. |
| `test/e2e-ai.mjs` | Playwright | AI suggestions, versions, regenerate, reply flow, Compose drafts, AI settings. |
| `test/e2e-data.mjs` | Playwright | JSON import and data surviving restarts. |
| `test/e2e-reports.mjs` | Playwright | Dashboard, reports, CSV/PDF, crash recovery. |

End-to-end tests use a throwaway data folder, AI test mode, a local stand-in
sign-in page and a stand-in for Chrome: no accounts needed, nothing posted.
