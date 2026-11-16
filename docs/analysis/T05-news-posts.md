# T05 · Posts from recent and trending news (Phase 1)

Planned with Rahul on 12 Nov 2026 and built (TRACKER.md, D8). Free Google News RSS only, no paid API.

## Flow
1. **News** (sidebar), current project. First visit: one AI request suggests **5 news topics** from the
   project's description and Context: industry, major players and competitors, trends, the audience's
   world. Editable chips, saved with the project (`projects.news_topics`); **Suggest again** replaces them.
   Keyword groups are not used: they are built to catch social posts, not news.
2. **Refresh news** (only on click; a second click within 30 minutes reuses the last fetch):
   - per topic `news.google.com/rss/search?q="<topic>" -<leave-out words> when:7d&hl=en&gl=US&ceid=US:en`
   - newest 20 per topic → one story per headline (`story_key`), most outlets kept → last 7 days,
     Latin-script headlines, no leave-out words, not seen before → stored (`news_items`)
   - the 30 unranked stories most covered and newest → **one AI request**: relevance 0–100, why it
     matters, post angle. Main list from 40/100; the rest under "Less relevant".
3. **Draft a post** (LinkedIn, X or Reddit) → the existing post drafting with the story: it knows only
   the headline, names the outlet, never copies or invents article details, adds the angle, links the
   source once, and lists the news under claims to check. Writing style (T07) and copy check apply.
   Compose opens with the draft ("From the news"); publishing is Copy & open (T13) or the Reddit draft.
4. **Dismiss** keeps the story as dismissed, so it does not come back.

## Numbers per refresh
5 requests to Google News · up to 100 stories read · usually 40–70 after merging and filters · 30 ranked ·
typically 10–20 in the main list. AI: 1 request per refresh, 1 per drafted post, 1 per topic suggestion.

## Not in Phase 1
Trending topics across sources (Hacker News, Inbox), competitor RSS feeds, paid news APIs, a daily digest.
