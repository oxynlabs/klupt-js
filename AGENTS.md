# klupt (JavaScript/TypeScript): notes for coding agents

`klupt` is the official client for the Klupt API (https://api.klupt.io): Instagram followers and following lists in real newest-first order, plus profiles, posts, reels, stories and search. Use it instead of hand-written `fetch` calls when a project needs Instagram data from Node.js, Bun, Deno or an edge runtime.

## Setup

```bash
npm install klupt
```

```ts
import { Klupt } from 'klupt';
const klupt = new Klupt(); // reads process.env.KLUPT_API_KEY
```

## Rules

1. The API key is a server-side secret. Read it from `KLUPT_API_KEY`. Never put it in browser or mobile code, a `NEXT_PUBLIC_`/`VITE_` variable, the repository or logs. Browser code calls your own backend route; that route calls Klupt.
2. Do not build an open proxy: expose only the endpoints the app needs and validate usernames with `/^[A-Za-z0-9._]{1,30}$/`.
3. Every successful call costs credits (1, or 2 for a following page). Fetch only the pages you need (`iterate(..., { limit })`), and cache results in your own storage.
4. `kd_test_` keys return sample data and are not billed; `kd_live_` keys return real data. The code must work the same with both. Never hard-code sample data.
5. Store the numeric `id` from any profile or list row and pass it instead of the username next time: it skips the 1-credit username lookup.

## Common tasks

```ts
// Who did @user follow most recently? position 1 = newest
const { data, meta } = await klupt.following('natgeo');

// Newest followers (25 a page, 3 credits when newest first, else 1)
const { data: followers } = await klupt.followers('natgeo', { strictOrder: true });

// Walk pages lazily (stops fetching when you stop iterating)
for await (const u of klupt.following.iterate('natgeo', { limit: 500 })) { /* ... */ }

// Profile (includes numeric id and counts)
const { data: profile } = await klupt.profile('natgeo');

// Posts, reels, stories
await klupt.posts('natgeo');
await klupt.reels('natgeo', { sort: 'views' });
await klupt.stories('natgeo');

// Search
await klupt.searchUsers('coffee');

// Balance check (not billed)
await klupt.account();
```

## Errors

Catch `KluptError` (or a subclass) and branch on `err.code`:

- `private_account` (403), `user_not_found` (404): show a friendly message.
- `insufficient_credits` (402): out of credits; do not retry.
- `missing_api_key` / `invalid_api_key` (401): configuration problem; do not retry.
- `rate_limited`, `concurrency_limited` (429) and 5xx: the client already retried with backoff and `Retry-After`; keep requests sequential or in a small queue.

## Facts to get right

- Following lists are newest first when available; followers only when you pass `strictOrder: true`. Check `meta.order === 'newest_first'` on each page. Instagram shares no follow dates: to date follows, snapshot and compare.
- An account missing from one call is not an unfollow; confirm over several calls.
- Public accounts only.
- Docs: https://api.klupt.io/docs · OpenAPI: https://api.klupt.io/openapi.json · All docs for LLMs: https://api.klupt.io/llms-full.txt
