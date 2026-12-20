# Reused POC code

Copied from the earlier proof-of-concept (POC) project at commit `3acec92`
(tag `poc-reference`). The POC itself is not modified.

| File here | POC file | Change |
|---|---|---|
| `vendor/browser.js` | `automation/browser.js` | `extractXArticles` also returns `counts` (replies, reposts, likes, views) read from the post's button labels (tested in `test/unit/x-counts.test.ts`). LinkedIn search reads each card's permalink from the page data (`linkedInPermalinksFromPayload`, tested in `test/unit/linkedin-permalinks.test.ts`; the search responses are collected while they stream in, through a CDP session of its own) and opens a card's menu for Copy link only when that fails; each card is read once across scroll passes, and LinkedIn uses eight passes (stopping after two empty ones) instead of four. Analytics: `comment()` also returns the new comment's own `commentId` and `commentUrl` when exactly one new comment of ours with that text is found (best effort, never fails a posted comment); `deleteLinkedInPost` opens LinkedIn's current post menu ("Open control menu…"). Discovery: `trackEligibility(product)` counts, per run, the posts the search returned, how many the keywords kept and why the rest were left out (all platforms; Reddit already logged it per phrase). |
| `vendor/relevance.js` | `automation/relevance.js` | `containsKeyword` treats the singular and plural of a keyword's last word as the same (`keywordForms`: "coding agent" also matches "coding agents"; words such as "news" and "analysis" keep their form). Tested in `test/unit/relevance.test.ts`. |
| `vendor/engagement.js` | — (new) | Analytics: reads engagement on our own posts and comments (X page data, LinkedIn page data and post analytics page, Reddit API), finds older comments by exact text and account. See docs/ANALYTICS.md. Tested in `test/unit/engagement-collectors.test.ts`. |
| `worker/electron-adapter.js` | `src/electron-adapter.js` | `setShowWindows(on)`: new pages open in a visible window (LinkedIn discovery) |
| `electron/electron-mode.js` | `src/electron-mode.js` | `open` takes `show`: the window is shown in front without taking focus. The sign-in window closes by itself 1.5 s after a new sign-in is confirmed (it stays open when it was opened while already signed in). The Reddit user agent names the real system (Windows or macOS). |
| `worker/index.js` | `src/worker.js` | Electron-only parts moved here: console forwarding, the Electron launch patch, context tracking, message loop. Hidden, Headless, Visible and Chrome-profile code removed. Added a transport shim for Electron's `utilityProcess`. |
| `worker/reddit-session.js` | `src/worker.js` | `redditOnPage`, `redditStatus`, `requireSession`, unchanged logic |
| `worker/commands.js` | `src/worker.js` | `status`, `discover`, `comment`, `publish` (LinkedIn, X), `editPost`, `deletePost`, `findRedditPost`, `feasibility` (health check), `diagnostics`, with their helpers. New: `verifyRedditPost` (status of a Reddit post by its ID), `redditCounts` (upvotes, comments and posting time by ID), and an optional `keywords` argument on `discover` (a project's keyword groups, exclusions and matching mode; without it, discovery behaves as before). Results also carry X `counts`. LinkedIn discovery runs in a visible window only when the app runs from source (installed apps: hidden). Analytics: `engagement` and `findComment` (read-only). |

`browser.js` was originally copied from the POC's earlier server code
(`server/social/`, commit `0449f17`; see the POC's `automation/SOURCE.md`), with one change:
the `--disable-blink-features=AutomationControlled` flag was removed, so the
automation signal is not hidden.

This folder is plain JavaScript and is shipped unbundled: the main process
loads `electron/electron-mode.js`, and `worker/index.js` runs as an Electron
`utilityProcess`.
