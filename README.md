# klupt

[![npm](https://img.shields.io/npm/v/klupt.svg)](https://www.npmjs.com/package/klupt)
[![CI](https://github.com/oxynlabs/klupt-js/actions/workflows/ci.yml/badge.svg)](https://github.com/oxynlabs/klupt-js/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Official JavaScript client for the Klupt API: Instagram followers and following lists in real newest-first order, plus profiles, posts, reels, stories and search.

- **Newest first:** `position: 1` is the most recent follow, on following and on followers you ask for with `strictOrder: true`. Every list says its order in `meta.order`.
- **Typed:** full TypeScript types for every endpoint and response.
- **Zero dependencies:** uses the global `fetch`. Node 20+, Bun, Deno, Cloudflare Workers, Vercel Edge.
- **Batteries included:** async iterators for pagination, retries with backoff that respect `Retry-After`, timeouts, typed errors, and what each call cost in `meta`.

The Python client is [`klupt` on PyPI](https://github.com/oxynlabs/klupt-python).

## Install

```bash
npm install klupt
# or: pnpm add klupt / yarn add klupt / bun add klupt
```

Get an API key at [api.klupt.io](https://api.klupt.io/signup) and set it as `KLUPT_API_KEY` on your server.

## Quickstart

```ts
import { Klupt } from 'klupt';

const klupt = new Klupt(); // reads process.env.KLUPT_API_KEY
const { data } = await klupt.following('nasa');
console.log(data[0].username); // the account @nasa followed most recently
```

## Who did @user recently follow?

`following()` returns the accounts a public profile follows in Instagram's real reverse-chronological order. The first page holds the newest ~200 follows.

```ts
import { Klupt } from 'klupt';

const klupt = new Klupt();
const { data, meta } = await klupt.following('natgeo');

console.log(meta.order); // "newest_first"
for (const user of data.slice(0, 10)) {
  console.log(user.position, user.username, user.full_name);
}
// 1 new_friend  New Friend
// 2 coffee.place  Coffee Place
// ...
```

For newest followers, ask for them with `strictOrder: true`:

```ts
const { data: newestFollowers } = await klupt.followers('natgeo', { strictOrder: true }); // 25 a page
```

Instagram does not share follow dates with anyone. To know *when* a follow happened, save the first page on a schedule and compare: see [`examples/new-followers-diff.ts`](examples/new-followers-diff.ts). An account missing from a single call is not an unfollow (a page can come back one row short); confirm over several calls before acting on it.

Without `strictOrder: true`, a followers page comes in no set order and costs 1 credit. With it, a page that comes back newest first costs 3 credits, and a page in any other order still costs 1. It never causes an error, but newest first is not guaranteed on every call, so check `meta.order` on each page.

## Pagination

Every list method returns one page (`data`, `pagination`, `meta`). To walk the cursor, use `.iterate()` for items or `.pages()` for whole pages. Both fetch lazily, so breaking out of the loop stops further (billed) calls.

```ts
// The 500 most recent follows (3 pages of ~200)
for await (const user of klupt.following.iterate('nasa', { limit: 500 })) {
  console.log(user.position, user.username);
}

// Page by page, at most 4 pages
for await (const page of klupt.followers.pages('nasa', { maxPages: 4 })) {
  console.log(page.data.length, page.meta.credits_charged);
}

// Manual cursor
const first = await klupt.posts('nasa');
const second = first.pagination.next_cursor ? await klupt.posts('nasa', { cursor: first.pagination.next_cursor }) : null;
```

Cursors are opaque and sealed: pass `pagination.next_cursor` back as-is, never build or edit one.

## Errors

Every failure throws a `KluptError` subclass with `status`, `code`, `message`, `requestId`, `details` and `retryAfter`. Failed calls are never billed.

```ts
import { Klupt, KluptError, NotFoundError, PermissionDeniedError, InsufficientCreditsError, RateLimitError } from 'klupt';

try {
  await klupt.following('someone');
} catch (err) {
  if (err instanceof PermissionDeniedError && err.code === 'private_account') {
    // public accounts only
  } else if (err instanceof NotFoundError) {
    // no such account
  } else if (err instanceof InsufficientCreditsError) {
    // out of credits: buy more in the dashboard
  } else if (err instanceof RateLimitError) {
    // still limited after the automatic retries; err.retryAfter is in seconds
  } else if (err instanceof KluptError) {
    console.error(err.status, err.code, err.message, err.requestId);
  }
}
```

| Class | HTTP | Example codes |
|---|---|---|
| `InvalidRequestError` | 400 | `invalid_request`, `invalid_cursor` |
| `AuthenticationError` | 401 | `missing_api_key`, `invalid_api_key` |
| `InsufficientCreditsError` | 402 | `insufficient_credits` |
| `PermissionDeniedError` | 403 | `private_account`, `account_not_approved`, `ip_not_allowed` |
| `NotFoundError` | 404 | `user_not_found` |
| `RateLimitError` | 429 | `rate_limited`, `concurrency_limited`, `key_quota_exceeded` |
| `ServerError` | 5xx | `upstream_unavailable`, `service_busy`, `upstream_timeout` |
| `KluptConnectionError` | none | `connection_error` (network) |
| `KluptTimeoutError` | none | `timeout` |

Full list: [api.klupt.io/docs/errors](https://api.klupt.io/docs/errors).

## Retries and timeouts

`429`, `500`, `502`, `503`, `504`, network errors and timeouts are retried twice by default with exponential backoff and jitter. When the API sends `Retry-After`, the client waits that long (up to `maxRetryAfter`, 30 s by default). A monthly key cap (`key_quota_exceeded`) is not retried.

```ts
const klupt = new Klupt({
  apiKey: process.env.KLUPT_API_KEY, // default
  timeout: 30_000,                   // ms per attempt, default 60000
  maxRetries: 3,                     // default 2
});

// Per call
await klupt.profile('nasa', { timeout: 10_000, maxRetries: 0, signal: AbortSignal.timeout(15_000) });
```

## Credits, cache and meta

Every answer carries `meta`:

```ts
const { meta } = await klupt.following('nasa');
meta.credits_charged;   // 2 (0 when cached)
meta.credits_remaining; // your balance
meta.cached;            // true = served from cache, not billed
meta.lookup_credits;    // present when 1 credit paid for looking up a username
meta.order;             // "newest_first" | "unspecified" (follow lists)
meta.request_id;        // quote it to support
```

Tip: profiles and list rows include the numeric `id`. Store it and pass the id instead of the username to skip the username lookup credit. For an all-digit username write `@12345` or pass `{ by: 'username' }`.

Check your balance with `await klupt.account()` (never billed).

## Sandbox keys

Keys that start with `kd_test_` return realistic sample data in exactly the live schema and are not billed. Use them in development and CI. Special usernames test your error handling: `private_anything` (403), `ghost_anything` (404), `hidden_anything` (empty list with `meta.list_hidden: true`). Code written against a test key works unchanged with a `kd_live_` key.

## Keep your key on the server

The API key is a secret that spends your credits. Call the API from your backend (a route handler, server action, worker or script), never from browser or mobile code. If a live key is used in a browser, this client logs a `console.warn`, and the API adds `meta.warning` to every answer (also passed to `console.warn`, or your own `onWarning` handler). See [`examples/nextjs-route-handler`](examples/nextjs-route-handler).

## All methods

| Method | Endpoint | Returns |
|---|---|---|
| `profile(user)` | `GET /v1/users/{user}` | `Profile` |
| `profileByUsername(username)` | `GET /v1/users/by-username/{username}` | `Profile` |
| `profileById(id)` | `GET /v1/users/by-id/{id}` | `Profile` |
| `followers(user)` | `GET /v1/users/{user}/followers` | page of `FollowItem`, newest first with `strictOrder: true` |
| `following(user)` | `GET /v1/users/{user}/following` | page of `FollowItem`, newest first |
| `posts(user)` | `GET /v1/users/{user}/posts` | page of `Post` |
| `reels(user, { sort })` | `GET /v1/users/{user}/reels` | page of `Media` |
| `tagged(user)` | `GET /v1/users/{user}/tagged` | page of `Media` |
| `reposts(user)` | `GET /v1/users/{user}/reposts` | page of `Media` |
| `stories(user)` | `GET /v1/users/{user}/stories` | page of `Story` |
| `highlights(user)` | `GET /v1/users/{user}/highlights` | page of `Highlight` |
| `accountDetails(user)` | `GET /v1/users/{user}/account-details` | `AccountDetails` |
| `related(user)` | `GET /v1/users/{user}/related` | page of `User` |
| `searchUsers(q)` | `GET /v1/search/users` | page of `User` |
| `searchHashtags(q)` | `GET /v1/search/hashtags` | page of `Hashtag` |
| `searchPlaces({ q, lat, lng })` | `GET /v1/search/places` | page of `Place` |
| `searchAudio(q)` | `GET /v1/search/audio` | page of `Audio` |
| `post(shortcodeOrUrl)` | `GET /v1/posts/{post}` | `Media` |
| `postStats(ids)` | `GET /v1/posts/stats` | `MediaStats[]` (1 to 20 posts) |
| `postComments(post, { sort })` | `GET /v1/posts/{post}/comments` | page of `Comment` |
| `postLikers(post)` | `GET /v1/posts/{post}/likers` | page of `User` |
| `commentReplies(comment, { post })` | `GET /v1/comments/{comment}/replies` | page of `Comment` |
| `commentLikers(comment)` | `GET /v1/comments/{comment}/likers` | page of `User` |
| `story(id)` | `GET /v1/stories/{story}` | `Story` |
| `highlight(id)` | `GET /v1/highlights/{highlight}` | page of `Story` |
| `hashtag(tag)` | `GET /v1/hashtags/{tag}` | `Hashtag` |
| `hashtagPosts(tag)` | `GET /v1/hashtags/{tag}/posts` | page of `Media` |
| `place(id)` | `GET /v1/places/{place}` | `Place` |
| `placePosts(id, { sort })` | `GET /v1/places/{place}/posts` | page of `Media` |
| `audio(id)` | `GET /v1/audio/{audio}` | `Audio` |
| `audioReels(id)` | `GET /v1/audio/{audio}/reels` | page of `Media` |
| `audioTrending()` | `GET /v1/audio/trending` | page of `Audio` |
| `resolve(url)` | `GET /v1/resolve` | `ResolveResult` (not billed) |
| `account()` | `GET /v1/account` | `Account` (not billed) |
| `status()` | `GET /v1/status` | service status (no key) |
| `get(path, query)` | any `GET /v1/...` | raw JSON |

Every list method also has `.iterate()` and `.pages()`. `user` is a username (`"nasa"`, `"@nasa"`) or a numeric id (`"25025320"`). All list and user methods accept `fresh: true` to skip the cache (billed as a live call). Public accounts only.

## Pricing

From $2.00 per 1,000 credits, pay as you go: 1 credit per successful call, 2 for a following page of up to about 200 accounts, 3 for a followers page you ask for newest first and get newest first. Failed calls and cached answers are not billed, and every answer shows its cost in `meta.credits_charged`. See [api.klupt.io/pricing](https://api.klupt.io/pricing).

## MCP server for AI assistants

Prefer asking in plain words? The hosted Klupt MCP server gives Claude, Cursor, VS Code Copilot and other assistants the same endpoints with the same key: [api.klupt.io/docs/mcp](https://api.klupt.io/docs/mcp).

## Links

- Docs: [api.klupt.io/docs](https://api.klupt.io/docs)
- Newest-first order explained: [api.klupt.io/docs/newest-first-order](https://api.klupt.io/docs/newest-first-order)
- OpenAPI 3.1 spec: [api.klupt.io/openapi.json](https://api.klupt.io/openapi.json)
- All docs for LLMs: [api.klupt.io/llms-full.txt](https://api.klupt.io/llms-full.txt)
- Notes for coding agents: [AGENTS.md](AGENTS.md)
- Support: [api@klupt.io](mailto:api@klupt.io)

## License

MIT © Oxynlabs, LLC
