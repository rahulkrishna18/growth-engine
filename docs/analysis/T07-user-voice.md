# T07 · Comments and posts in the person's own writing style

Analysed and agreed with Rahul on 10–11 Nov 2026, then built (see TRACKER.md, D7).

## What it does
AI drafts of replies and posts follow how the person writes **English**: grammar patterns,
sentence length, vocabulary level and word choice. **Only the style, never the content**:
no sentences, topics, opinions, stories, names or facts are reused.

## How content is kept out (three layers)
1. **Measured locally** (no AI, `src/main/services/style-text.ts`): sentence length, contractions,
   British or American spelling, I/we/you, questions, exclamation marks, emoji, dashes, line breaks.
2. **Described by one AI call** (`STYLE_SYSTEM` in `prompts.ts`) that must return no quotes, topics,
   names, numbers or opinions. The app also removes any sentence touched by 6 words in a row from
   the texts, and quotes of more than 3 words. Style words must be lower-case connectors (no names).
   No sample snippets ever go into draft prompts.
3. **Copy check on every draft**: 6 words in a row shared with the person's earlier writing on that
   platform (samples and their replies and posts in the app) → "Read before posting" warning.

## Rules (D7)
- Correct English: their patterns, not their mistakes. English drafts only.
- Project facts and brand rules always win; the house style wins unless "Keep the house style rules"
  is switched off (then emoji, dashes, exclamation marks and hashtags follow the person).
- Per platform (social accounts are shared on the Mac). Opt-in.

## What it learns from
Only the person's **own** writing: posts and comments read from the platform, or pasted.
**Never** replies and posts made in the app: they are often AI drafts (Rahul's first LinkedIn style,
learned from 5 unchanged AI drafts, described the AI, not him). A style learned earlier from them is
not used in drafts until it is learned again. App posts still take part in the copy check.

## When the platform is read
| When | Reads the platform? |
|---|---|
| "Learn from LinkedIn / Reddit / X" clicked | Yes: own latest 10 posts and 10 comments (learning also uses the newest 10 of each). LinkedIn: Posts and Comments activity pages (3 page loads); Reddit: 3 API calls; X: replies tab (about 4 page loads). Within the daily analytics limit |
| Last read over 30 days ago | Only a reminder in Settings, Inbox and Compose: Refresh / Not now (asked again in a week). Reads only on Refresh |
| Drafting, posting in the app | Never |
The X and LinkedIn readers log what the page held (Settings → Log), to tell an empty profile from a
changed page. Neither has been run against a real account by Claude.

## Measure
The edit rate (`comments.edited`: AI draft changed before posting) should fall once styles are on.

## Not done
Pacing guide for posting (how often to post per platform): proposed, not built; T04/T06.
