# T02: finding posts that match the product (ICP filtering)

Status: decided (D9, Rahul, 16 Nov 2026) and built. Written 16 Nov 2026; updated 17 Nov 2026 after the first real runs.

## The problem
Discovery found posts with each platform's own search, using the project's search phrases, and kept the ones containing the project's keywords. Many posts shared the words without being about the product's problem. The AI only judged fit (the 0–100 relevance score) when someone asked for a reply draft on a post.

## Options considered (chat, 11 and 16 Nov 2026)
| | How posts are found | How they are filtered | Notes |
|---|---|---|---|
| A | AI web search only | AI | No account risk, but search engines index little of LinkedIn and X, often without dates. In two test searches on 16 Nov ("sovereign AI"), most results were profile pages and older posts |
| B | Platform search (as before) | AI scores every found post | Fresh posts from the last 7 days; precision comes from the score |
| **B + A (chosen)** | Platform search, plus AI web search as an extra source | AI scores every post from both | Expected to add mainly Reddit threads, but Reddit blocks Anthropic's search (see below), so web search covers LinkedIn and X |

## Decision (D9)
- Platform search stays the main source. When the project allows it, the AI's web search adds posts from LinkedIn and X (not Reddit, see below), with searches the AI plans from the product.
- Every found post is scored against the product: **up to 25 posts per AI request**, each sent with **up to 3,000 characters** (LinkedIn's maximum, so LinkedIn posts and nearly all X and Reddit posts go in whole).
- Three levels (Rahul, 17 Nov 2026): **Strong** 70 and above, **Moderate** 40 to 69, **Weak** below 40. Strong matches are shown in Discovery by default; moderate and weak ones are one click away and are never deleted.
- **Comments stay manual.** A reply is drafted for one post per request, only when the person clicks (the project's auto-draft option stays off by default).

## What was built
- **Match score.** After "Find new posts", the project's new posts are scored in the background, 25 per request, 3 requests at a time, with no cap per run (17 Nov 2026: at one request at a time and 200 per run, 220 posts took about 5 minutes and left some unscored). The only cap is the app's AI limit, 100 requests per person per hour. Progress shows as "N of M scored", and if a run stops (AI service down, limit reached) the reason shows above the list with the Score button. Each post shows "Strong match · 86" (green), "Moderate match · 55" (amber) or "Weak match · 18" (grey) and one line on why. A post the AI leaves out of its answer is sent up to 3 more times in the same run (first real run, 17 Nov 2026: 11 of 12 posts came back). Posts from before T02, or found while AI was off, are under "Not scored yet" until scored, with a "Score" button above the list.
- **Discovery filter.** The options are "Strong match" (the default; "Any match" when AI is not set up), "Moderate match", "Weak match", "Not scored yet" and "Any match", each with its count. Posts not scored yet are only under "Not scored yet" (Rahul, 18 Nov 2026; before that they showed with the strong matches). Under the list a line reads "Not shown: N moderate, M weak, K not scored yet", with a link to show each. "Best match (AI)" sorts by the score.
- **AI web search.** A new project setting, on by default for new and existing projects: "Also search the web with AI on Find new posts". Each run asks for up to 15 posts from the last 30 days on the project's LinkedIn and X, with at most 5 searches. The AI plans the searches from the product facts (who it is for, the problems it solves, the words those people use); the project's search phrases are given as background only. The searches it ran and how many results each returned show on the result card and in Activity. The app keeps a post only when:
  1. its link came back from the search itself (an invented link is dropped);
  2. it is a single post or thread on one of the project's platforms (profiles and pages are dropped);
  3. it is not dated before the search period.

  The project's leave-out words apply. The keyword boxes do not, because the score judges these posts. For a web post the excerpt from the search result is shown, with a note to open the post for the full text. Reddit's exact time and counts are read by ID as usual.
- **Reddit is left out of web search.** Anthropic's API refuses reddit.com ("The following domains are not accessible to our user agent: ['reddit.com']", first real run, 16 Nov 2026), because Reddit blocks its crawler. Reddit's own search still runs. If the API refuses another site later, the app drops it and searches the rest once more, and the card shows the real reason.
- **Why 30 days for web search.** In the first working run (16 Nov 2026, SwiftCog, LinkedIn and X) the AI ran 5 searches and listed no posts. Search engines list few LinkedIn and X posts, and new ones late, so the web search looks back 30 days instead of 7.
- Activity logs each web search ("Searched the web (AI)") with what was kept and what was left out and why.

## Costs (estimates; check Settings → AI usage after a real run)
List prices from Anthropic's model table (cached 6 Oct 2026); the app's default model is Claude Sonnet 4.6 at $3 input / $15 output per million tokens.
- **Scoring 25 posts:** about 7,000 to 20,000 input tokens (posts of 1,000 to 3,000 characters) and about 1,000 to 2,000 output tokens. That is roughly US$0.05 to $0.09 per request, or about $0.20 to $0.35 per 100 posts. The project facts are cached between the requests of one run when they are long enough to cache (short facts are sent in full each time, which costs little).
- **Web search:** $10 per 1,000 searches, so at most 5 cents per run for searches, plus tokens for reading the results (estimate: a few cents).
- The app's own limits still apply: 100 AI requests per person per hour and 800 per day for the whole app.
- Settings → AI shows requests and tokens, not dollars, and does not include the per-search fee. The number of web searches is noted on each web-search request in the usage log.

## Limits and open points
- First real runs (16 Nov 2026): scoring worked. Web search first failed on Reddit (fixed as above), then found nothing on LinkedIn and X with the team's phrases. The changed searches (planned from the product, 30 days) are checked in test mode only. If they still find little, the shown searches will tell whether web search is worth its cost, or should be switched off and option B kept alone.
- The 70 threshold is a starting point. If too many good posts land under Moderate, the levels are two constants (`STRONG_MATCH`, `MODERATE_MATCH`).
- The Dashboard's "waiting in Discovery" count still includes moderate and weak matches.
- The project setup still writes narrow keyword boxes. With the score doing the filtering, Broad matching or emptier keyword boxes may now find more. Not changed.
- The web search tool with dynamic filtering needs Claude Sonnet or Opus 4.6 or later; other models get the basic web search.

## Sources
- Anthropic API reference bundled with Claude Code (web search tool `web_search_20260209`, $10 per 1,000 searches, `pause_turn`), read 16 Nov 2026.
- Test searches for LinkedIn posts about "sovereign AI", 16 Nov 2026 (this chat).

## Update 18 Nov 2026: scores spread within each level
- **What happened:** in ReDefiNER, 13 of 17 strong matches scored exactly 72. The AI had only the three levels to go on, so it picked a number just above 70 and kept reusing it.
- **New steps inside each level:**
  - Strong: 90–100 asks for a tool or solution for exactly the product's problem; 80–89 has the problem and talks about handling it; 70–79 discusses the area.
  - Moderate: 55–69 is close to the problem; 40–54 is the field only.
  - Weak: 20–39 is a related word or field; 0–19 is unrelated.
- **Instruction added:** the AI is told to use the whole range and to give different posts different scores.
- **Effort:** scoring runs at medium effort instead of low, so the AI reads each post more carefully. Output tokens per request go up; the per-request estimate under Costs is now on the low side.
- **"Score all again":** added, then removed the same day at Rahul's request. Posts scored before 18 Nov keep their old score, and only newly found posts get the finer scores.
