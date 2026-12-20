# CLAUDE.md: how to work in this project

Growth Engine: an Electron app (macOS and Windows) for LinkedIn, X and Reddit. It finds conversations, drafts replies, and publishes posts from the user's own accounts. See `README.md` and `docs/` for the architecture.

Each session knows only what is in this folder (`TRACKER.md`, `LOG.md`, `logs/chat-log.md` and the Git history), not earlier chats. That's why everything gets written down.

**Start of every session:** read this file, then `TRACKER.md` ("Where we are now" first), then the last rows of `LOG.md`, and continue from there.

## 1. The work loop (always follow it)
1. Open `TRACKER.md` and work only on the task Rahul names (for example "start T03" or "next"). If he says "next", take the first task that isn't `Done`.
2. Do **only that task**, exactly as written in `TRACKER.md`. Don't start other tasks or extra changes on your own; suggest them instead.
3. **Check your own work:** run `npm run typecheck` and `npm run test:unit`, plus the e2e script for the area you touched (`test/e2e-*.mjs`). Run the app (`npm run dev`) when a change shows up on screen.
4. **Update the records** (section 3).
5. Post the **DONE report** (section 5) and **stop**.
6. Wait for Rahul:
   - **"Yes, …" / "next" / "start Tn"**: start that task.
   - **"FIX: …"** or a list of changes: fix exactly that, check again, and report DONE again.
   - **"commit"**: commit (section 4).
   - Anything unclear: ask **one** short question and wait.

**Analyse tasks** (T02, T04, T06, and the analysis part of T07 and T09) end with a written finding in `docs/analysis/Tnn-<short-name>.md`: what was found, sources and dates, options, and a recommendation. Don't change any code until Rahul picks an option.

## 2. Rules
- **R1. No commit or push unless Rahul asks** in that message ("commit", "Yes, commit", "Fix, then commit").
- **R2. One task at a time.** Never run two tasks together and never move on without Rahul's go-ahead.
- **R3. No guessing.** If an API key, account, limit or product fact is missing, stop and ask. For open decisions, use the default in `TRACKER.md` › Decisions log and carry on.
- **R4. Platform safety.** Don't post, comment, like or send anything on a real LinkedIn, X or Reddit account while testing. Use the test fixtures (`test/fixtures`). The app keeps automation low (T04): no new automatic actions without a decision row.
- **R5. Never commit secrets:** `.env`, API keys, cookies, saved sessions or tokens.
- **R6. Match the code around you:** its naming, comment density and idioms. IPC changes go through `src/shared/ipc.ts`, `src/preload/index.ts` and `src/main/ipc.ts` together.

## 3. Records (at every event)
Events: **STARTED, DONE, FIX, PROCEED, COMMIT, BLOCKED, QUESTION, DECISION.**
At every event:
1. Add **one row** to `LOG.md` (newest at the bottom; never edit old rows).
2. Update the task's **Status** in `TRACKER.md` and rewrite the one-line **Where we are now**.
3. New decisions go into `TRACKER.md` › Decisions log (D1, D2, …); open problems go into Open issues.

Every message Rahul types in this folder is saved word for word in `logs/chat-log.md` by `.claude/hooks/log-chat.sh`. It stays on this machine (`logs/` and `.claude/` are in `.gitignore`, not committed). Never paste a password or key into the chat.

## 4. Commits
- Branch: `main` (D1). Commit only when asked (R1), then push.
- Commit the code only. `TRACKER.md`, `LOG.md` and `logs/chat-log.md` are local working records (in `.gitignore`), not committed.
- Message format: `T03 DONE · default search period 7 days`, `T01 FIX: copy button on mobile width`, or `T02 ANALYSIS · ICP filter options`.
- Put the short commit id in the matching `LOG.md` row (local file).

## 5. DONE report (use exactly this)
```
Tn — <name> — DONE, waiting for your check

Changed: <files, or the analysis doc>
What it does now: <2–4 lines, user-visible behaviour>
Checks: typecheck ✓/✗ · unit ✓/✗ · e2e <script> ✓/✗ · ran the app ✓/—
Not done / limits: <none or list>
Decisions made (defaults used): <D-numbers or none>
Questions: <none or list>
Not committed (say "commit" to commit)

How to check (2–5 min): <exact clicks in the app>
```
Then **stop**.
