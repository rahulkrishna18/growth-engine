# T18: Reddit reading refused (HTTP 403)

Status: analysis, waiting for Rahul's choice. Written 17 Nov 2026. No code changed.

## What is happening
- Since at least 16 Nov 2026, 17:11 (the oldest entry in the app's log), Reddit answers **HTTP 403 (Forbidden)** to every request the app makes to Reddit's data endpoints (`/api/info.json`, `/comments/….json`, the search listing `.json`) from the app's signed-in Reddit window.
- Reddit's normal **pages** still load, so Discovery still finds Reddit posts, but only as search cards (title, subreddit, age).
- Affected:
  - Analytics for Reddit comments and posts ("Last check: Reddit answered HTTP 403")
  - full post text in Discovery (the T02 fix uses `/api/info.json`)
  - counts and exact posting times after a search
  - finding a reply on Reddit by account and time (T11)
  - reading Reddit history for writing style (T07)
- Not caused by the session: Rahul signed out and in again (17 Nov), and it still fails.
- It worked about two weeks ago (Reddit comments captured on 4 Nov 2026 have their numbers).

## Why (outside sources, 17 Nov 2026)
Reddit has been closing access to its data during 2026. The sources are mostly third-party blogs, some of which sell alternative data services. I could not reach Reddit's own policy pages, so the dates below are reported, not confirmed.
- **The `.json` pages are being blocked step by step.** Anonymous `.json` requests have returned 403 since about late May 2026, and more routes were blocked around October, also with a normal browser identity ([dev.to](https://dev.to/tonywangca/why-reddit-blocked-unauthenticated-json-in-2026-and-how-to-still-get-reddit-data-58b9), [Crawlora](https://crawlora.net/blog/reddit-json-api-blocked-2026), [reddit-post-notifier issue #67](https://github.com/flytaly/reddit-post-notifier/issues/67)). The app's signed-in requests are now refused too.
- **Self-service API keys ended in November 2025.** Under Reddit's Responsible Builder Policy, every new API app and any access to Reddit data needs Reddit's approval first ([Reduck](https://reduck.ai/use-cases/reddit-bot-rules-ai-agents), [Fetchlayer](https://fetchlayer.dev/blog/reddit-api-closed-2026), [Redditapis](https://www.redditapis.com/blogs/reddit-data-api-2026)).
- **New public API requests are reported closed from 31 October 2026,** and the remaining public Data API access is reported to close in March 2027 ([Imisofts](https://imisofts.com/blog/reddit-api-pricing/), [Fetchlayer](https://fetchlayer.dev/blog/reddit-api-closed-2026)).
- **Commercial use needs a written agreement with Reddit.** There is no public price list; the most cited figure is $0.24 per 1,000 calls (from 2023), and the free tier, 100 requests per minute per app, is for non-commercial use ([Octolens](https://octolens.com/blog/reddit-api-pricing), [Prowlo](https://prowlo.com/blog/reddit-data-api)). Growth Engine would count as a commercial product.
- Developers report weeks without an answer, or refusals without a reason, when applying ([Redditapis](https://www.redditapis.com/blogs/reddit-data-api-2026)).

## What this means
The fix I first suggested, "register a free Reddit app and use the official API", is **probably not available any more**. Self-service keys are gone, new requests are reported closed, and commercial use needs a contract. Reading Reddit's data in another way after Reddit refused it (other hosts, the user's cookies on other endpoints, reading the numbers off pages) would get around a block Reddit put there on purpose. That is against Reddit's terms and risks Rahul's Reddit account, which is also the account used to reply. I do not recommend it, and it is not offered below.

## Options
| | What | Reddit analytics | Reddit post text in Discovery | Effort | Risk |
|---|---|---|---|---|---|
| **1** | **Ask Reddit for API access** (Responsible Builder Policy request, as the app's publisher, for commercial use) | Yes, if approved | Yes, if approved | The owner applies; the OAuth reading is built after approval (about a day) | Approval unlikely or slow; may need a paid contract; new requests may already be closed |
| **2** | **Honest Reddit card plus your own numbers** | You type upvotes and replies when you look (optional); the card says "Reddit no longer gives these numbers to apps · Open on Reddit" | Search card only (as now); "Open" shows the full post | Small (half a day) | None |
| **3** | **Reddit without analytics** | Replies still recorded and counted, no engagement numbers; the 403 message replaced by a plain note | Search card only | Very small | None |
| — | Read the same data another way | — | — | — | Not offered: against Reddit's terms, account risk |

Options 2 or 3 can be done now, and option 1 can run alongside them. If Reddit approves, the app switches to the official API.

## Recommendation
**Option 2 now, and option 1 in parallel if Reddit numbers matter long term.**
- Option 2 removes the confusing "HTTP 403" and keeps Analytics honest.
- It stops the app from sending requests Reddit already refuses: every Check and every search currently makes them. That matters for the account (T04).
- It lets you record the numbers you care about by hand.
- Whether to apply to Reddit (option 1) is a business decision: it is a contract with Reddit.

Also part of options 2 and 3: stop calling the refused endpoints in Discovery (counts and post text) and in Analytics, so the app no longer sends Reddit requests it knows will be refused. LinkedIn and X are not affected.

## Sources (read 17 Nov 2026)
- Reddit API access and policy: [Reduck](https://reduck.ai/use-cases/reddit-bot-rules-ai-agents), [Fetchlayer](https://fetchlayer.dev/blog/reddit-api-closed-2026), [Prowlo](https://prowlo.com/blog/reddit-data-api), [Imisofts](https://imisofts.com/blog/reddit-api-pricing/), [Redditapis](https://www.redditapis.com/blogs/reddit-data-api-2026)
- Pricing and limits: [Octolens](https://octolens.com/blog/reddit-api-pricing), [SocialCrawl](https://www.socialcrawl.dev/blog/reddit-data-api-2026), [Mentio](https://mentio.dev/blog/reddit-api-pricing/)
- The `.json` block: [dev.to](https://dev.to/tonywangca/why-reddit-blocked-unauthenticated-json-in-2026-and-how-to-still-get-reddit-data-58b9), [Crawlora](https://crawlora.net/blog/reddit-json-api-blocked-2026), [GitHub issue](https://github.com/flytaly/reddit-post-notifier/issues/67)
- The app's own log (`app.log`, 16–17 Nov 2026) and its engagement records.

## Update 18 Nov 2026: Reddit post text in Discovery
- Reddit search used to take the full post text from the `.json` listing, which is refused (HTTP 403). The new search page gives only a short snippet, and when it gave none the app kept the card's own text ("r/Rag · 19h ago" and the title).
- Fix: Reddit search now reads Reddit's classic search page (`old.reddit.com/search`). Each result there carries the post's own text, author, exact time, score and comment count. It is the same one page load per search phrase as before, and no extra requests are made: the refused `.json` listing is no longer requested.
- If the classic page can't be read, the app falls back to the new search page with its snippet only (never the card text).
- Posts saved earlier as title cards get their text the next time a search finds them, and are then scored again.
- Link posts (a link with no text of their own) still show only their title, as on Reddit.
