# Analytics — published posts and comments

Engagement on the posts and comments **we** publish on LinkedIn, Reddit and X:
likes/reactions, replies, reposts and views, read on the user's computer with
the connected accounts, stored in SQLite with a snapshot per reading, and shown
on the **Analytics** screen.

Everything here was checked against the real sites on **13 October 2026**
before it was built. Where a number cannot be read reliably, the app shows
**N/A** — never 0, and never a guess.

---

## 1. What each platform gives

✅ read reliably · 🟡 read, with a caveat · N/A not available

### Our posts

| Metric | LinkedIn | X | Reddit |
|---|---|---|---|
| Likes / reactions | ✅ sum of reactions of every type (types kept too) | ✅ likes | 🟡 **score** = upvotes − downvotes (Reddit gives no separate likes, and blurs scores slightly) |
| Replies | ✅ comments | ✅ replies | ✅ comments |
| Reposts | ✅ reposts | ✅ reposts (quotes kept as an extra) | N/A — not public |
| Views | N/A — not on the post page (impressions exist only on a separate analytics page for our own posts, which is **not read**, to keep one page per post) | ✅ views | N/A — `view_count` is empty even for the poster |
| Extras | reactions by type | quotes, bookmarks | upvote ratio |

### Our comments

| Metric | LinkedIn | X (a reply is a tweet) | Reddit |
|---|---|---|---|
| Likes | ✅ reactions (by type) | ✅ | 🟡 score |
| Replies | ✅ | ✅ | ✅ (including replies Reddit folds into "more") |
| Reposts | N/A | ✅ | N/A |
| Views | N/A — not shown for comments | ✅ | N/A |

### How they are read

| Platform | Source | Cost |
|---|---|---|
| X | The post or reply page; X's own data for it (`TweetDetail`) has exact counts. | 1 page per item |
| LinkedIn | The post page; LinkedIn's page data has `ReactionType_<TYPE>_<urn>`, `commentCount-<urn>`, `repostCount-<urn>` for the post and `ReactionType_…`, `replyCountBinding-<comment urn>` for each comment. | **1 page per post page** (covers our post and our comments on it) |
| Reddit | Our own profile pages (T18, D10): `old.reddit.com/user/me/comments/` and `/submitted/`, newest 100 each, read in the page: score for comments and posts, comment count for posts. A comment's reply count is not on the profile (N/A). Since mid-November 2026 Reddit answers HTTP 403 to its `.json` data endpoints, which the app used before. | 1 page for comments + 1 page for posts per Check |

LinkedIn's `reactionsCount` is a computed expression in the page data, not a
number; reading it loosely picked up the *next* key's number. The app sums the
per-type counts instead and only accepts a value stored directly under its key.

---

## 2. Our comments' own IDs

A comment's numbers can only be read again if its own ID is known. Since this
change, the app captures it when posting; for comments posted earlier, it looks
each one up once.

| Platform | Captured when posting | Found later (older comments) |
|---|---|---|
| X | From X's own response to the reply (`CreateTweet`): the new tweet's ID. | On the post: our account, the same visible text, replying to that post. |
| LinkedIn | On the post page: the comment element `replaceableComment_urn:li:comment:(…)` that holds our text and is written by our profile, and was not there before posting. | The same, on the post page. |
| Reddit | Our profile's comments page: ours on that post, with the same text, not there before posting (T18). | The same. |

**Rule:** an ID is saved only for a **sure** match among our account's
comments on that post (on X, replies to that post), leaving out comments of
ours already tracked there and, on X and Reddit, ones posted after the reply
was marked posted:
1. exactly one with the same text (on LinkedIn its first 150 characters, as
   LinkedIn may shorten long comments); else
2. the only comment of ours left (its text was edited on the site); else
3. the one clearly closest in words (at least half the copied words, and
   20 points ahead of the next).

Two identical comments, several equally close, or none, means the comment is
marked **untrackable** with the reason; nothing is guessed.

**Replies posted by hand (Copy & open).** The app doesn't post replies; it
copies them, and the person marks them posted. The comment's own link may be
pasted then ("Link to your comment"), and it is tracked by that ID at once
(`id_source = 'pasted'`); otherwise it is found as above on the next Check.
Edits on the site are kept: on X and Reddit, each reading saves the comment's
current text (and `edited`, when it started as an AI suggestion). LinkedIn's
comment text on the page includes the name and headline, so it is not saved.

Verified on 13 October 2026:

| | Result |
|---|---|
| Reddit (1 older comment) | found exactly (`t1_…`) |
| X (1 older reply, text "Nice") | found exactly (matched on the visible text, without the leading `@mention`) |
| LinkedIn (3 older comments) | 2 found exactly; 1 **hidden by LinkedIn** (the post reports 4 comments, shows 2, and `hasHiddenFilteredComments: true`) → untrackable |
| LinkedIn, live (approved test post and comment, deleted afterwards) | the new comment's ID captured right after posting (the post's analytics page was also readable, but is not used: one page per post) |
| X and Reddit, capture while posting | not tested by posting (not approved); the same matching was verified on the existing reply and comment |

---

## 3. Limitations

- **History starts when tracking starts.** Older posts and comments get their
  current numbers; the sites do not give past values.
- **Untrackable comments.** LinkedIn can hide a comment from the post's comment
  list (spam or "low relevance" filtering); such a comment cannot be found or
  measured. Identical comments on the same post are also untrackable.
- **Reddit:** a net score instead of likes; no views, no shares.
- **LinkedIn:** no views (impressions would need a second page per post, so
  they are not read); comments far down a long thread may not be in the
  first set LinkedIn loads (after three checks in a row without finding it,
  the item stops as "gone").
- **The app must be open** for checks to run; missed checks run late.
- **Accounts must be connected;** a signed-out platform pauses.
- **Deleted or removed** items stop as "gone" (X/LinkedIn not found three
  times in a row, Reddit `removed_by_category` or `[deleted]`).

---

## 4. How it works

**Manual by default.** Choosing a day on the Analytics screen (today when it
opens; ◀ ▶ or the date field) only shows the numbers already read. Nothing is
read until someone clicks **Check**: then every post and comment **published
that day** that the person may see is checked — older comments without an ID
are looked up first, then the numbers are read (also ones read recently).
Clicking Check for another day while a check runs lets the current job
finish, then checks the new day. **Refresh now** checks one item. Progress is
shown per platform (checking, checked, not connected, today's limit reached),
and the button becomes **Check again**.

There are **no automatic background checks**. A Check runs like this:

```
Check (Analytics screen, one day) — per platform, at the same time:
  connected? no other analytics job running? within today's limit?
    1. older comments without an ID      → job 'findComment' (one each)
    2. the day's posts and comments      → jobs 'engagement' (background, small batches)
         worker (automation/worker/commands.js)
           → automation/vendor/engagement.js: collectX / collectLinkedIn / collectReddit
    3. results → engagement_targets (latest) + engagement_snapshots (when changed)
    4. event:analytics / event:analyticsCheck → the screen updates
```

**Gentle by design:** background priority (user actions always go first), one
analytics job per platform at a time, small jobs (LinkedIn ≤ 4 pages, X ≤ 5,
Reddit ≤ 20 requests), read-only, and a daily limit per platform. The screen
counts it in "posts": one LinkedIn or X post page, or one Reddit request,
is one post:

| Setting (Settings → Analytics, administrators) | Default |
|---|---|
| LinkedIn posts per day | 30 |
| X posts per day | 60 |
| Reddit posts per day | 50 |

Today's use is counted from the job history (a failed job counts its whole
allowance). **Refresh now** on an item checks it at once and counts against
the same limit.

**Not found / errors:** not found → try again in 6 h, stop after three in a
row; an error (network, site) → try again in 1 h.

---

## 5. Data

Migration 6 (`src/main/db/schema.ts`, `SQL_006_ANALYTICS`):

| Table / column | Holds |
|---|---|
| `comments.external_id`, `comment_url`, `id_source`, `id_note` | The comment's own ID and link; `captured` (when posted), `matched` (found later) or `untrackable` (with the reason). |
| `engagement_targets` | One row per tracked post or comment: what the collector looks for, the page it is read on, state (`active`, `done`, `gone`, `untrackable`), next check, misses, the latest numbers (NULL = N/A) and extras (JSON). |
| `engagement_snapshots` | Every reading that changed something: time, numbers, extras, source (`page_data`, `post_analytics`, `api`). |

---

## 6. The screen

**Analytics** (sidebar), one day at a time — the day the posts and comments
were **published**, today by default. Filters in one row (published on: ◀ date ▶
and Today; posts and/or comments; project;
platforms); the **Check** button for that day, with its progress afterwards; tiles with
the day's totals and the change from the day before; breakdowns by platform,
by project, and posts vs comments; every post and comment of that day with its
numbers, and for each one its extras, trend charts (engagement, and views as
its own chart — never a second axis), every reading, **Open** and **Refresh
now**. Members see their own items; administrators everyone's (as in Reports; there is no person filter).

The platforms give current totals only, not past values per day: a day's view
shows the latest numbers of what was published that day, and an item's trend
comes from the readings the app has taken.

Chart colours (likes, replies, reposts, views) are fixed per metric and were
checked for colour-vision deficiency in light and dark mode; values are always
also in the tables.

---

## 7. Code

| File | Role |
|---|---|
| `automation/vendor/engagement.js` | Readers and finders per platform, the collectors, `findComment`. Pure parsers are unit-tested (`test/unit/engagement-collectors.test.ts`). |
| `automation/vendor/browser.js` | `comment()` returns `commentId` / `commentUrl` (best effort; never fails a posted comment). Also: LinkedIn delete uses the current post menu ("Open control menu…"). |
| `automation/worker/commands.js` | Worker commands `engagement` and `findComment`. |
| `src/main/db/repos/engagement.ts` | Targets, schedule (`nextCheckAt`), recording checks, daily usage, batching (`pick`). |
| `src/main/services/engagement.ts` | The scheduler, limits, settings, Refresh now. |
| `src/main/services/analytics.ts` | Totals, groups, gains per day, items; access. Unit-tested (`test/unit/analytics.test.ts`). |
| `src/renderer/src/screens/Analytics.tsx`, `components/AnalyticsCharts.tsx` | The screen and its charts. End-to-end test: `test/e2e-analytics.mjs`. |


## Posts published by hand (Copy & open, T14)
LinkedIn and X posts are published by the person; the app only knows the text marked posted.
- With the post's link (when marking it posted, or **Add link** later in Compose or Analytics), it is
  tracked by its ID straight away.
- Without it, the post shows "Looking for it on the next Check". On **Check** for that day, one job per
  platform reads the person's latest posts (X: profile tab, 2 page loads; LinkedIn: Posts or All
  activity, 3), posts only, and matches each by text: same text, else the only one left, else the
  clearly closest (either way, since LinkedIn cuts long posts off at "…see more"), never one already
  tracked or published after it was marked. Found: its link is saved and it is read like any post.
  Not sure: untrackable with the reason, and **Add link** still works.

## "I've posted" clicked without posting (T15)
- **Not posted after all** takes a reply or post back while it has not been found on the platform:
  the Inbox notice right after Mark as replied (the post leaves New), the reply on the card
  (Replied filter), the posted card in Compose, and the Analytics item ("Not found on X. Did you post
  it?"). The record and its analytics entry go; an Inbox post with no other reply is New again, so the
  same text can be copied once more. Once found on the platform (or given its link) it stays.
- **Safer matching:** a mark records when it was copied and when it was marked posted. Where the
  platform gives times (X, Reddit), only a comment or post published between the two (10 minutes'
  slack) counts. "The only one left" also needs at least 30 % of the words, unless its time is in that
  window, so an older comment or post is never taken for one that was not posted.
