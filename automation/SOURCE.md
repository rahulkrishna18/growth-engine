# Reused POC code

Copied from `~/Documents/growth-engine-poc` at commit `3acec92` (tag
`poc-reference`). The POC itself is not modified.

| File here | POC file | Change |
|---|---|---|
| `vendor/browser.js` | `automation/browser.js` | one addition: `extractXArticles` also returns `counts` (replies, reposts, likes, views) read from the post's button labels. Nothing else changed. Tested in `test/unit/x-counts.test.ts`. |
| `vendor/relevance.js` | `automation/relevance.js` | none (identical) |
| `worker/electron-adapter.js` | `src/electron-adapter.js` | none (identical) |
| `electron/electron-mode.js` | `src/electron-mode.js` | none (identical) |
| `worker/index.js` | `src/worker.js` | Electron-only parts moved here: console forwarding, the Electron launch patch, context tracking, message loop. Hidden, Headless, Visible and Chrome-profile code removed. Added a transport shim for Electron's `utilityProcess`. |
| `worker/reddit-session.js` | `src/worker.js` | `redditOnPage`, `redditStatus`, `requireSession`, unchanged logic |
| `worker/commands.js` | `src/worker.js` | `status`, `discover`, `comment`, `publish` (LinkedIn, X), `editPost`, `deletePost`, `findRedditPost`, `feasibility` (health check), `diagnostics`, with their helpers. New: `verifyRedditPost` (status of a Reddit post by its ID), `redditCounts` (upvotes, comments and posting time by ID), and an optional `keywords` argument on `discover` (a project's keyword groups, exclusions and matching mode; without it, discovery behaves as before). Results also carry X `counts`. |

`browser.js` was originally copied from `growth-engine-server/server/social/`
at commit `0449f17` (see the POC's `automation/SOURCE.md`), with one change:
the `--disable-blink-features=AutomationControlled` flag was removed, so the
automation signal is not hidden.

This folder is plain JavaScript and is shipped unbundled: the main process
loads `electron/electron-mode.js`, and `worker/index.js` runs as an Electron
`utilityProcess`.
