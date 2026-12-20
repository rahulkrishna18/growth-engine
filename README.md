<div align="center">

# Growth Engine

**A desktop app that finds relevant conversations on LinkedIn, Reddit and X, drafts replies with AI, and helps you publish from your own accounts.**

Electron · React · TypeScript · SQLite · Claude API &nbsp;|&nbsp; macOS and Windows

</div>

![Discovery: posts found for a project, scored for fit, with an AI-drafted reply](docs/screenshots/01-discovery.png)

## Contents

[Overview](#overview) · [Key features](#key-features) · [Screenshots](#screenshots) · [Tech stack](#tech-stack) · [Design decisions](#design-decisions) · [Getting started](#getting-started) · [User guide](#use) · [Testing](#test) · [Packaging](#package) · [Architecture](#how-it-is-built) · [Limitations](#known-limitations)

## Overview

Growth Engine is for people who build or sell a product and want to join the
conversations where it is relevant, without spending hours searching feeds.
For each **project** you describe the product, its facts and its brand rules.
The app then searches LinkedIn, Reddit and X for matching posts, scores how
well each one fits, and drafts a reply that stays inside the facts you gave it.
You read, edit and send; nothing is posted without a click from you.

Everything runs on your own computer. Browser automation uses the app's own
Chromium (Electron) with one saved session per platform, the data lives in a
local SQLite file, and the only outside service is the AI provider you choose.

## Key features

- **Multi-platform discovery.** Search LinkedIn, Reddit and X per project,
  with full-text search, platform and status filters, time ranges and sorting.
  Posts are cleaned and de-duplicated, and each one gets a fit score from 0 to 100.
- **AI reply drafts you control.** Several versions per post, each with a
  different angle (direct answer, own experience, practical tip, counterpoint,
  a question). Every draft says whether it mentions your product, and explains
  why it was written. A "Read before posting" warning shows when a post is a
  poor fit.
- **Guardrails against made-up claims.** The AI may only state the facts and
  follow the brand rules written in the project. The post is passed as data
  with its markup neutralised, and replies are checked and tidied before you
  see them.
- **Compose with AI.** Draft LinkedIn, X and Reddit posts from a short brief.
  Copy & open puts the text on your clipboard and opens the site's post box.
- **News to posts.** Pulls recent news for a project, ranks the stories with a
  post angle, and opens a draft in Compose.
- **Analytics.** Likes, replies, reposts and views on what you published,
  read from your own signed-in accounts, with a trend per post. Checks run
  only when you click, with a daily limit per platform.
- **Reports.** Everything posted, edited and deleted in any date range, by
  platform, project and day, exported as CSV or PDF.
- **Safe by design.** Posting limits per platform, no hidden background
  posting, writes that are never retried automatically, and a full activity log.
- **Private and local.** Passwords are hashed (bcrypt), secrets are encrypted
  with the OS keychain, and a light and dark theme is included.

## Screenshots

| | |
|---|---|
| ![Projects](docs/screenshots/02-projects.png)<br>**Projects**: what to look for, where, and what the AI may say. | ![Compose](docs/screenshots/06-compose.png)<br>**Compose**: draft a post with AI, then Copy & open. |
| ![Analytics](docs/screenshots/03-analytics.png)<br>**Analytics**: engagement on your published posts and comments. | ![Reports](docs/screenshots/05-reports.png)<br>**Reports**: what was posted and found, as CSV or PDF. |
| ![Posts and comments](docs/screenshots/04-analytics-posts.png)<br>**Per-post readings** with a trend for each. | ![Accounts](docs/screenshots/07-accounts.png)<br>**Accounts**: one saved session per platform. |

## Tech stack

| Area | Technology |
|---|---|
| Desktop shell | Electron (main, preload and renderer processes, context isolation and sandbox on) |
| UI | React, TypeScript, Tailwind CSS |
| Build | electron-vite, electron-builder (macOS dmg and zip, Windows installer) |
| Data | SQLite with better-sqlite3, versioned migrations, FTS5 full-text search |
| Automation | Playwright code running in a separate Electron host process, one worker per platform |
| AI | Anthropic Claude API: structured JSON output, prompt caching, usage logging and rate limits |
| Security | bcryptjs, OS keychain encryption (Electron safeStorage), per-call access checks on every IPC call |
| Tests | Vitest (unit) and Playwright (end-to-end against the real app) |

## Design decisions

- **A person stays in the loop.** The app drafts and the user publishes.
  Reddit blocks posts made from automated browsers, so Reddit drafts open in a
  normal Chrome window and the app only verifies the result.
- **One lane per platform.** Jobs run one at a time per platform, in
  parallel across platforms, at least 10 seconds apart for writes, with limits
  that the main process enforces even if the window is changed.
- **Typed IPC.** The renderer reaches the app only through a typed contract
  (`src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/ipc.ts`).
- **Migrations never touch the repositories.** Each migration runs in one
  transaction with its own SQL, so old data upgrades safely, and the database
  is backed up before any upgrade.
- **Prompts are cached and versioned.** One system prompt per project is the
  same for every request, so the API reads it from the cache and cost stays low.

## Getting started

Node 22.12+ (the project pins 22.23.3 in `.nvmrc`; run `nvm use` first),
Google Chrome (only for Reddit posts). Copy `.env.example` to `.env` for local
development settings (`ANTHROPIC_API_KEY`, `GE_CLAUDE_MODEL`); the app reads it
only when run from the project folder (`npm run dev` / `npm start`), and `.env`
is never committed or packaged. Packaged apps take the key from Settings → AI.

```
cd growth-engine
nvm use
npm install
npm run dev        # development, hot reload for the UI
npm start          # build once and run (production bundle)
```

## Use

**Signing in to the app.** The start screen has **Sign in** and **Sign up**
tabs. The first account made on a Mac is the administrator (searches, comments
and posts made before that are assigned to them); anyone who signs up after
that gets a member account and is signed in straight away. Accounts exist only
in that Mac's database, so an account from another Mac does not work there.
"Keep me signed in on this Mac" keeps the session for 30 days (encrypted with
the Keychain).
Social accounts are shared by everyone using the app on this Mac for now; each
person connecting their own is planned, as is a central (organisation or
individual) login.

| Screen | What it does |
|---|---|
| **Dashboard** | The first screen: the last 7 or 30 days of one project or all (comments, posts, posts found, AI drafts used and edited, with the change against the 7 days before), a daily chart, bars per platform and project, how many AI drafts were posted as written or edited, what is waiting in the inbox, and the latest actions with their details. |
| **Discovery** | The current project's discovered posts. **Find new posts** searches the project's platforms. Search (full text), platform and status filters with counts, found-within range, AI filter (with or without an AI draft, strong / moderate or strong / weak fit, drafts that mention the project), sorting (newest found, newest posted, most engagement, best fit by the AI's score), pages of 10/20/50. Each card: cleaned text with See more/See less, original post time (approximate where the site only says "16h") and when it was found, likes/comments/reposts/views where the platform shows them ("—" when it does not), the project keywords it matched, your earlier replies, Reply and Dismiss/Restore, and the AI reply tools (see AI below). |
| **Projects** | Create, edit and delete projects: name, description, context and brand rules (the only facts AI may use), automatic AI suggestions on/off, keyword groups, exclusions, strict or broad matching, and per platform: on/off, search phrases, filters. Deleting hides a project; its posts, comments and reports are kept. |
| **Quick search** | Search a platform without saving results (the earlier Discover screen), with the same cleaning and counts as Discovery. **Suggest a reply** and **Why this post?** on a result keep that one post in the current project's Discovery and open the Inbox's reply panel there (AI drafts, versions, tracked reply). |
| **Analytics** | Engagement on your own published posts and comments, one day at a time (the day they were published, today by default): **Check** reads that day's posts and comments (likes/reactions, replies, reposts and views where the platform gives them, N/A otherwise), only when clicked, with daily limits per platform; there are no automatic background checks. Totals, breakdowns by platform, project and type, and each post or comment with its trend and readings. See [docs/ANALYTICS.md](docs/ANALYTICS.md). |
| **Reports** | What was posted, edited and deleted in a date range, saved as CSV or PDF (see Reports below). |
| **Accounts** | Connect LinkedIn, Reddit and X. A sign-in window of the app opens; sign in with your password ("Continue with Google/Apple" may not work there). It closes by itself once you're in. Status is checked at start-up and every 30 minutes. |
| **Compose** | Choose the project the post is for. **Draft with AI** writes a first draft from a brief into the editor. LinkedIn and X: **Copy & open** copies the post and opens the site's post box (X with the text filled in); you publish it there and click **Mark as posted**. Analytics finds the post among your latest posts on the next Check (or paste its link, then or later with **Add link**). The app does not publish. Reddit: see below. |
| **News** | Recent news for the current project from Google News (free, no key): five news topics (suggested by AI, editable), **Refresh news** reads the last 7 days, AI ranks the stories with why each matters and a post angle. **Draft a post** opens Compose with a draft about the story; you publish it as usual. Nothing is fetched unless you click Refresh. |
| **Activity** | Every job, newest first, with errors and links (administrators also see who ran it); all Reddit posts with their live status; **History**: sign-ins, people, projects, discovery runs, AI settings and saved reports. |
| **Settings** | Your account and password, AI status (administrators: model, API key, test, usage), appearance (System / Light / Dark, also in the sidebar; saved), version, Chrome location, health check per platform, site diagnostics; data folder and log for administrators. |

Below 1180 px wide the sidebar becomes an icon rail (names on hover).

### AI

AI only drafts. Nothing is posted until you click Reply or Publish and confirm,
and what is posted is the text in the box, edited or not.

- **On a post** (Discovery): **Suggest a reply** or **Why this post?** reads the
  post once and returns the reply, why the post fits the project (fit and a
  0–100 score, the line it responds to, a summary) and **Why this comment?**
  (the approach, and a "Read before posting" warning when the post is a poor
  fit or the reply could read as an advert). **Mention** sets how much a reply
  may mention the project: let AI decide, none, subtle, or recommend it when
  asked. **Regenerate** writes a different version, by default with the next
  unused angle (direct answer, own experience, practical tip, counterpoint, a
  real question), or the angle you pick; it sees the earlier versions so it
  does not paraphrase them. Versions can be browsed; edits are marked and can
  be undone. Each draft says whether it mentions the project.
- **Automatic suggestions** (per project, off by default): after **Find new
  posts**, replies are drafted in the background for up to 20 new posts, two
  at a time. Off: AI runs only when you ask.
- **Draft with AI** (Compose): a brief, optional points and link, how much to
  mention the project, and a length, give an editable draft (Reddit: title and
  text) and a list of claims to check before publishing.
- **Settings → AI**: everyone sees whether AI is ready and the model.
  Administrators choose the model (Claude Sonnet 4.6, the default; Sonnet 5.5;
  Opus 5.5), save or remove the Anthropic API key (encrypted with the
  Keychain; the window never receives it back, only its last four
  characters), test the connection, and see requests and tokens for the last
  24 hours and 30 days. Key: Settings first, else `ANTHROPIC_API_KEY`. Model:
  Settings first, else `GE_CLAUDE_MODEL`, else `claude-sonnet-4-6`.
- **Limits:** 100 requests per person per hour and 800 for the whole app per
  day. Every request is logged in `ai_usage` (tokens, cache reads, success),
  without its text.

**Prompts** (`src/main/services/ai/prompts.ts`). One system prompt per project
holds the house style (plain, specific, no em dashes, emojis or hashtags, no
invented numbers or experiences), the promotion levels and when each is
allowed, and the project's description, context and brand rules as the only
facts AI may state. It is the same text for every request of a project, so it
is cached (Anthropic prompt caching) and later requests read it from the cache.
The post goes into the user message as data, inside `<post>` tags with its
markup neutralised and the instruction to ignore instructions inside it, with
the platform's length and format, the requested mention level, and your last
few posted replies (so new ones do not repeat them). Answers are structured
JSON (a schema per request type); requests use adaptive thinking at medium
effort. The app then removes dashes, emojis and arrows, cuts X replies to fit
at a sentence end, and corrects the mention label if the text names the
project. Opus 5.5 and Sonnet 5.5 requests have Anthropic's server-side
fallback for refusals turned on.

### Reports

**Reports** lists every action in a date range by **when it happened**: a
comment posted today counts today even if its post was found last week.

- **Actions:** comments (posted or failed), posts (LinkedIn and X published by
  the app, including ones deleted later; Reddit posts that are live, being
  checked, removed by Reddit or not confirmed), post edits and deletions, and
  failed publishing. Reddit drafts that were never posted are left out.
- **Filters:** today, yesterday, the last 7 or 30 days, this or last month, or
  any dates; one project (deleted projects included in the data); platforms;
  and, for administrators, one person. Members always see only their own
  actions; administrators see everyone's. This is checked in the main process.
- **On screen:** totals; counts by platform, project, person and day; and the
  actions, filterable (comments, posts, edits and deletions, problems). Each
  action opens to show:
  - the post it replied to (text, author, when it was posted and found);
  - the AI summary and "Why this post?";
  - "Why this comment?";
  - the AI draft it started from and whether it was edited;
  - the error, if it failed.
- **CSV** (spreadsheets): one row per action, every action, with the same
  details in columns. It is UTF-8 with a byte-order mark so Excel shows
  accents and emoji correctly. A cell starting with `=`, `+`, `-` or `@` gets a
  leading `'`, so a post's text can never run as a spreadsheet formula.
- **PDF** (to share): the totals, the count tables and the latest 1,000
  actions with their details, printed by the app's own Chromium (in a hidden
  window with JavaScript off; no PDF library).
- **Saving:** both files go where you choose; **Show in Finder** opens the
  folder. Each saved report is recorded in Activity → History. Times are this
  Mac's local time.

### Reddit posts

Reddit's filters removed posts made from any automated browser in the POC
tests (2026-10-07), whoever typed them, and kept posts
made in Chrome started without automation. So Reddit posts are published by
you:

1. **Open draft in Chrome** opens Google Chrome (started normally: no
   Playwright, no automation flag) with the app's own Chrome profile, on the
   subreddit's submit page with the title and body in the link. If Reddit
   leaves a field empty, use **Copy title** / **Copy body**. The first time,
   sign in to Reddit in that Chrome window; it stays signed in.
2. Check the draft, choose the flair, click **Post** in Chrome.
3. The app finds the post's ID: from Reddit's `?created=t3_<id>` redirect in
   that Chrome's History (then it closes Chrome for you), or after you click
   **I've posted**, or from a link you paste. History is only a hint.
4. The status comes from Reddit: the post is checked by ID in the app's
   signed-in Reddit session (**Live** / **Removed** / **Not confirmed**), again
   after about 2 and 10 minutes because Reddit's filters act late, and on
   **Check again**.

Reddit comments stay automated.

## Test

```
npm run typecheck
npm run test:unit  # database, migrations, JSON import, repositories, cleaning, AI prompts, reports (vitest)
npm test           # unit tests, build, then the real app: e2e.mjs, e2e-data.mjs, e2e-users-projects.mjs, e2e-ai.mjs, e2e-reports.mjs
```

`test/e2e-ai.mjs` and the unit tests run AI in test mode (`JSD_AI_FAKE=1`):
canned answers in the right shape, no AI service called, no cost.

`test/e2e-reports.mjs` covers the dashboard, report filters, members' limits,
the CSV and PDF files (the test answers the save dialog), the inbox's AI
filters, AI drafts recorded with Reddit posts, and recovery from a crashed
window page.

`test/e2e-data.mjs` starts the app twice on one data folder: the first start
imports JSON files shaped like the pre-SQLite ones, the second checks that
nothing is imported again and that history and settings survived. The app tests
use a throwaway data folder, a stand-in for Chrome
(`test/fixtures/fake-chrome.sh`) and a local page instead of the sites' login
pages. It needs no accounts and posts nothing. With real test accounts, also
check by hand: connect each platform, search, reply to your own test post,
publish and delete a LinkedIn and an X post, and post one Reddit draft.

## Package

```
npm run dist:mac   # dist/: …-mac-arm64.dmg (Apple Silicon) and …-mac-x64.dmg (Intel), plus .zip; ad-hoc signed, not notarized
npm run dist:win   # dist/: …-windows-x64-setup.exe, unsigned
```

**Icons and logo.** The app mark (two rising chevrons on an indigo tile) is
drawn in code: `src/renderer/src/components/Brand.tsx` for the app, and
`python3 scripts/make-brand-assets.py` (Pillow; macOS for `.icns`) for the app
icon (`build/icon.icns`, `build/icon.ico`, `build/icon.png`) and the Windows
tray icon.

**Windows.** Build on a Windows PC (or a Windows CI runner) with `npm run
dist:win`. A Mac can also build the installer, without setting the program
name, version and icon in the `.exe`:
`npm run build && npx electron-builder --win --x64 -c.win.signAndEditExecutable=false`.
The installer is per user (no administrator rights) and lets you choose the
folder; unsigned, so Windows SmartScreen asks once (More info → Run anyway).
On Windows the app has a normal title bar, keeps running in the notification
area (tray) when its window is closed, encrypts the AI key and "keep me signed
in" with Windows data protection instead of the Keychain, finds Chrome through
its App Paths registration or install folders, and closes it by asking its
windows to close. Everything else is the same code on both systems.

**Not yet tested on Windows** (no Windows PC so far): the installer, the
tray, the Reddit draft flow in Chrome (finding, closing, reading History while
Chrome runs), and the end-to-end tests, which use a shell script as the
stand-in for Chrome and the `sqlite3` command line (macOS only for now).

## How it is built

```
src/
  main/            Electron main process (TypeScript)
    index.ts         entry: runs the app, or the automation host (JSD_AUTOMATION_HOST=1)
    app.ts           window, lifecycle, keeps running with the window closed
    host.ts          automation host: background Electron process (no Dock icon)
                     that owns the hidden windows the automation drives
    ipc.ts           the IPC API (the only way the UI reaches the app)
    reused.ts        loads the reused POC JavaScript in automation/
    services/
      auth.ts          app sign-in: passwords, sessions, "keep me signed in"
      users.ts         people and roles (administrators)
      projects.ts      projects: cleaning, access, current project
      discovery.ts     a project's discovery: search, clean, de-duplicate, store, Reddit counts
      records.ts       comments and published posts recorded from finished jobs
      reports.ts       reports and the dashboard: who sees what, counts, groups
      report-files.ts  the CSV and the page that becomes the PDF (no Electron; unit-tested)
      report-export.ts save dialog, PDF printing in a hidden window
      ai/              AI drafts: config (key, model), prompts, client (limits,
                       request, errors, usage), drafter (replies, versions,
                       post drafts, automatic suggestions), text clean-up, test mode
      accounts.ts      social accounts: status, sign-in windows, sign-out
      automation-host.ts  starts/stops the host and talks to it
      workers.ts       one automation worker per platform (utilityProcess)
      job-queue.ts     queue, history, write pacing
      reddit-posts.ts  Reddit drafts in Chrome, post detection, verification
      chrome.ts        finds/launches/quits Chrome, reads its History (macOS and Windows)
      tray.ts          Windows: notification-area icon (open, quit)
      logger.ts
    db/                SQLite (better-sqlite3), see Data below
      index.ts           open (with backup), migrate, close
      database.ts        connection settings, statement cache, JSON columns
      migrations.ts      versioned migrations (PRAGMA user_version)
      schema.ts          SQL of each migration
      legacy-import.ts   one-time import of the old JSON files
      repos/             jobs, reddit-posts, created-posts, accounts, settings, users, activity, projects, posts, ai, reports
  preload/         window.jsd bridge (contextIsolation, sandbox)
  renderer/        React UI (Tailwind)
  shared/          types and IPC contract
automation/        reused POC JavaScript, unbundled (see automation/SOURCE.md)
  vendor/browser.js, relevance.js   Growth Engine Playwright code (changes in SOURCE.md)
  electron/electron-mode.js         sessions, hidden windows, sign-in
  worker/                           the POC worker, Electron mode only
```

- **Browser:** Electron's Chromium only; there are no browser-mode settings.
  Sign-in windows run in the app process, which never enables remote
  debugging, so they are not marked as automated. Automation runs in the
  separate host process, which does enable it, and its pages report
  `navigator.webdriver = true`. Nothing hides that, and the user agent is
  Electron's default. If a site filters automated actions (as Reddit does with
  new posts), the flow gets a user step instead.
- **LinkedIn discovery:** each result card's link is read from the search
  page's own data (the permalink LinkedIn's Send action carries), so no
  card's menu is opened; a card without an unambiguous link there falls back
  to Copy link. It runs in a visible window only when the app runs
  from source (`npm run dev`); installed apps keep it hidden, like all other
  automation.
- **Sessions:** one persistent Electron partition per platform
  (`persist:jg-<platform>`), in the app and in the host. Sign-in happens in
  the app; the cookies are then handed to the host, and copied back before
  the next sign-in.
- **Jobs:** one lane per platform (one job at a time, platforms in parallel),
  user actions before background checks, at least 10 s between writes per
  platform. Writes are never retried automatically; a failed write that may
  have reached the site says so. All history is kept in the database (the
  Activity list shows the latest 300).
- **Posting limits** (fixed, per platform and per connected account, so shared
  by everyone using the app on this computer): comments at most 5 a day, 5
  minutes apart; posts at most 5 a day, 10 minutes apart (Reddit: drafts
  opened in Chrome, unless cancelled). Over a limit the Reply / Publish / Open
  draft button is disabled with when the next one is allowed, and the main
  process refuses it too (`services/write-limits.ts`). The day resets at local
  midnight. Writes that may have reached the site count; refusals do not.
- **Data:** `~/Library/Application Support/Growth Engine/` (sessions,
  `data/`, `logs/app.log`, `chrome-profile/` for Reddit drafts,
  `automation-host/`).
- **Database:** `data/app.db` (SQLite, WAL, foreign keys on), opened before
  anything else at start-up and closed last on quit. Each migration runs in one
  transaction with its version number (`PRAGMA user_version`); released
  migrations are never edited. Before upgrading an existing database the app
  copies it to `data/backups/` (newest five kept). An app older than the data
  refuses to open it rather than guess. Migration 2 imports the JSON files used
  before SQLite (`jobs.json`, `reddit-posts.json`, `accounts.json`,
  `settings.json`) once; invalid records are skipped and counted, and each file
  is renamed to `*.imported.json` only after the import committed. A migration
  never uses the repositories (they follow the latest schema); each writes
  with SQL for the schema of its own version.
- **Tables:** `settings`, `social_accounts`, `jobs`, `created_posts` (1);
  `users`, `sessions`, `activity_log`, `organizations` (reserved for central
  login) (3); `projects`, `project_platforms`, `discovered_posts` with the
  `discovered_posts_fts` full-text index, `comments` (4). Jobs, created posts,
  comments and discovered posts carry their user and project. Migration 4 also
  copies comments and LinkedIn/X posts from the job history into `comments`
  and `created_posts`, so reports include earlier work. `ai_suggestions` (every
  AI version: reply, explanations, angle, mention level, tokens) and `ai_usage`
  (5); a comment or published post made from an AI draft keeps its suggestion
  and whether it was edited.
- **Discovered posts:** cleaned by `src/shared/normalize.ts`, which removes
  LinkedIn's own header ("Feed post", author, "• 3rd+", "16h •", "Follow") and
  footer (buttons, counts printed twice, "… more") and its duplicate title,
  drops a Reddit body line that repeats the title, and reads counts (LinkedIn
  from its footer only, Reddit by ID afterwards, X from its buttons). Each post
  has a stable key (`li:activity:<id>`, `t3_<id>`, `x:<id>`), so tracking
  parameters do not create duplicates; the same text under another link in a
  project counts as a duplicate. Unknown counts are stored as NULL and shown as
  "—".
- **Failures:**
  - An uncaught error in the main process is written to the log, and the app
    keeps running its jobs.
  - Errors in the window go to the same log.
  - If the window's page crashes, it is loaded again, at most 3 times in 5
    minutes; after that the app shows a message. Your session and jobs live
    in the main process and are not affected.
  - A screen that fails to draw shows the error and "Try again"; the other
    screens keep working.
  - Every IPC call checks who is signed in, and "Show in Finder" only opens
    files the app saved in that session.

## Distribution

Internal builds are ad-hoc signed and not notarized: teammates open them with
right-click → Open the first time. For wider distribution:

1. Sign with a Developer ID Application certificate (Apple Developer
   Program), remove `disable-library-validation` from
   `build/entitlements.mac.plist`, and set `notarize: true`.
2. Ship the automation host as a prebuilt helper bundle inside the app, signed
   at build time. Today the app makes it on first start, as the POC did: an
   APFS clone of the app marked `LSUIElement` and ad-hoc signed
   (`services/automation-host.ts`). A Developer ID signature would not cover
   that copy.
3. Then turn on the `enableCookieEncryption` fuse, so sessions are encrypted
   with a Keychain key. It stays off until step 2, because the host copy has a
   different signature and the Keychain would ask for access.
4. Add an update channel (for example `electron-updater` with a private feed).
5. Windows: sign the installer and the app with a code-signing certificate
   (or Azure Trusted Signing) so SmartScreen does not warn, and add an app icon
   (`build/icon.ico`).

## Known limitations

- The background automation host is a copy of the app bundle and keeps the
  app's bundle ID (`com.growthengine.app`), so anything that addresses the
  app by bundle ID (for example `tell application id … to quit`) can reach the
  host instead of the app. To fix with the signed helper bundle (Distribution,
  step 2), which should get its own ID.
- Session cookies are stored by Electron unencrypted on disk (protected by
  file permissions and FileVault) until the cookie-encryption fuse is on (see
  Distribution).
- The automation host listens for remote debugging on 127.0.0.1 on a random
  port while the app runs; another local process could connect to it.
- Reddit post verification needs Reddit connected in the app. The Chrome used
  for posting has its own Reddit sign-in, and the two may be different
  accounts; verification by post ID works either way.
- Whether Reddit fills the draft from the link can change; Copy title / Copy
  body always work.
- X login in the app's sign-in window passed in the POC tests; X has blocked
  logins from automated browsers before. Sign-in windows are not automated.
- The AI prompts were checked live with Claude Sonnet 4.6 only. Sonnet 5.5 and
  Opus 5.5 can be chosen, but their requests (including the server-side
  fallback) have not been run against the service yet.
- Reports cover what this Mac's app did (its own database). Combined reports
  across Macs need the central login planned for later.
- The PDF lists the latest 1,000 actions of a range (its totals cover all of
  them); the CSV lists every action.
- AI can still state something the project facts do not support; the "claims
  to check" list and the "Read before posting" warnings are prompts for a
  person to check, not a guarantee.
