import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AuthenticationError,
  InsufficientCreditsError,
  Klupt,
  KluptConnectionError,
  KluptTimeoutError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  ServerError,
} from '../src/index.js';

type Call = { url: URL; init: RequestInit };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function mockFetch(...responses: Array<Response | Error | ((call: Call) => Response | Promise<Response>)>) {
  const calls: Call[] = [];
  let i = 0;
  const fn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: new URL(String(input)), init };
    calls.push(call);
    const next = responses[Math.min(i++, responses.length - 1)];
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(call) : next.clone();
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const meta = (extra: Record<string, unknown> = {}) => ({
  request_id: 'req_test',
  cached: false,
  cache_age_seconds: 0,
  credits_charged: 1,
  credits_remaining: 999,
  ...extra,
});

const row = (position: number) => ({
  position,
  id: String(1000 + position),
  username: `user_${position}`,
  full_name: `User ${position}`,
  is_private: false,
  is_verified: false,
  profile_pic_url: 'https://example.com/p.jpg',
});

const page = (from: number, count: number, next: string | null) => ({
  data: Array.from({ length: count }, (_, k) => row(from + k)),
  pagination: { next_cursor: next, has_more: next !== null, page_size: count },
  meta: meta({ order: 'newest_first', credits_charged: 2 }),
});

const errorBody = (code: string, message = 'msg') => ({
  error: { code, message, request_id: 'req_err', docs: 'https://api.klupt.io/docs/errors' },
  meta: { request_id: 'req_err', credits_charged: 0 },
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('requests', () => {
  it('sends the key in X-Api-Key and builds the URL', async () => {
    const m = mockFetch(json(page(1, 2, null)));
    const klupt = new Klupt({ apiKey: 'kd_test_abc', fetch: m.fetch });
    const res = await klupt.following('nasa', { strictOrder: true, by: 'username' });

    expect(m.calls[0].url.toString()).toBe('https://api.klupt.io/v1/users/nasa/following?by=username&strict_order=true');
    const headers = m.calls[0].init.headers as Record<string, string>;
    expect(headers['X-Api-Key']).toBe('kd_test_abc');
    expect(headers['User-Agent']).toMatch(/^klupt-js\//);
    expect(res.data[0].position).toBe(1);
    expect(res.meta.order).toBe('newest_first');
    expect(res.meta.credits_charged).toBe(2);
  });

  it('reads KLUPT_API_KEY from the environment', async () => {
    vi.stubEnv('KLUPT_API_KEY', 'kd_test_env');
    const m = mockFetch(json({ data: { status: 'ok' } }));
    const klupt = new Klupt({ fetch: m.fetch });
    await klupt.account();
    expect((m.calls[0].init.headers as Record<string, string>)['X-Api-Key']).toBe('kd_test_env');
  });

  it('throws AuthenticationError before any call when no key is set', async () => {
    vi.stubEnv('KLUPT_API_KEY', '');
    const m = mockFetch(json({}));
    const klupt = new Klupt({ fetch: m.fetch });
    await expect(klupt.profile('nasa')).rejects.toBeInstanceOf(AuthenticationError);
    expect(m.calls).toHaveLength(0);
  });

  it('status() needs no key', async () => {
    vi.stubEnv('KLUPT_API_KEY', '');
    const m = mockFetch(json({ data: { status: 'ok' } }));
    const res = await new Klupt({ fetch: m.fetch }).status();
    expect(res.data.status).toBe('ok');
    expect((m.calls[0].init.headers as Record<string, string>)['X-Api-Key']).toBeUndefined();
  });

  it('encodes path segments and maps every endpoint', async () => {
    const m = mockFetch(() => json({ data: [], pagination: { next_cursor: null, has_more: false }, meta: meta() }));
    const k = new Klupt({ apiKey: 'kd_test_x', fetch: m.fetch });
    await k.profile('@12345');
    await k.profileByUsername('nasa');
    await k.profileById('528817151', { fresh: true });
    await k.followers('528817151', { cursor: 'abcdefghijklmnopq' });
    await k.posts('nasa');
    await k.reels('nasa', { sort: 'views' });
    await k.tagged('nasa');
    await k.reposts('nasa');
    await k.stories('nasa');
    await k.highlights('nasa');
    await k.accountDetails('nasa');
    await k.related('nasa');
    await k.searchUsers('nasa');
    await k.searchHashtags('space');
    await k.searchPlaces({ lat: 1.5, lng: 2.5 });
    await k.searchAudio('song');
    await k.post('https://www.instagram.com/p/C0abc123/');
    await k.postStats(['a1', 'b2']);
    await k.postComments('C0abc123', { sort: 'newest' });
    await k.postLikers('C0abc123');
    await k.commentReplies('111', { post: 'C0abc123' });
    await k.commentLikers('111');
    await k.story('222');
    await k.highlight('333');
    await k.hashtag('#space');
    await k.hashtagPosts('space');
    await k.place('444');
    await k.placePosts('444', { sort: 'recent' });
    await k.audio('555');
    await k.audioReels('555');
    await k.audioTrending();
    await k.resolve('https://instagram.com/nasa');
    await k.account();
    await k.status();

    const paths = m.calls.map((c) => c.url.pathname + c.url.search);
    expect(paths).toEqual([
      '/v1/users/%4012345',
      '/v1/users/by-username/nasa',
      '/v1/users/by-id/528817151?fresh=true',
      '/v1/users/528817151/followers?cursor=abcdefghijklmnopq',
      '/v1/users/nasa/posts',
      '/v1/users/nasa/reels?sort=views',
      '/v1/users/nasa/tagged',
      '/v1/users/nasa/reposts',
      '/v1/users/nasa/stories',
      '/v1/users/nasa/highlights',
      '/v1/users/nasa/account-details',
      '/v1/users/nasa/related',
      '/v1/search/users?q=nasa',
      '/v1/search/hashtags?q=space',
      '/v1/search/places?lat=1.5&lng=2.5',
      '/v1/search/audio?q=song',
      '/v1/posts/https%3A%2F%2Fwww.instagram.com%2Fp%2FC0abc123%2F',
      '/v1/posts/stats?ids=a1%2Cb2',
      '/v1/posts/C0abc123/comments?sort=newest',
      '/v1/posts/C0abc123/likers',
      '/v1/comments/111/replies?post=C0abc123',
      '/v1/comments/111/likers',
      '/v1/stories/222',
      '/v1/highlights/333',
      '/v1/hashtags/%23space',
      '/v1/hashtags/space/posts',
      '/v1/places/444',
      '/v1/places/444/posts?sort=recent',
      '/v1/audio/555',
      '/v1/audio/555/reels',
      '/v1/audio/trending',
      '/v1/resolve?url=https%3A%2F%2Finstagram.com%2Fnasa',
      '/v1/account',
      '/v1/status',
    ]);
  });

  it('honours a custom baseURL', async () => {
    const m = mockFetch(json({ data: {}, meta: meta() }));
    await new Klupt({ apiKey: 'kd_test_x', fetch: m.fetch, baseURL: 'http://localhost:8080/v1/' }).account();
    expect(m.calls[0].url.toString()).toBe('http://localhost:8080/v1/account');
  });
});

describe('pagination', () => {
  it('iterate() follows next_cursor and stops at limit without fetching more', async () => {
    const m = mockFetch(json(page(1, 200, 'cursor_page_2_xxxxxxx')), json(page(201, 200, 'cursor_page_3_xxxxxxx')), json(page(401, 200, 'cursor_page_4_xxxxxxx')));
    const klupt = new Klupt({ apiKey: 'kd_test_x', fetch: m.fetch });
    const out = [];
    for await (const u of klupt.following.iterate('nasa', { limit: 250 })) out.push(u);
    expect(out).toHaveLength(250);
    expect(out[249].position).toBe(250);
    expect(m.calls).toHaveLength(2);
    expect(m.calls[1].url.searchParams.get('cursor')).toBe('cursor_page_2_xxxxxxx');
  });

  it('iterate() ends when next_cursor is null', async () => {
    const m = mockFetch(json(page(1, 25, 'c2_xxxxxxxxxxxxxxxx')), json(page(26, 10, null)));
    const klupt = new Klupt({ apiKey: 'kd_test_x', fetch: m.fetch });
    const out = [];
    for await (const u of klupt.followers.iterate('nasa')) out.push(u.username);
    expect(out).toHaveLength(35);
    expect(m.calls).toHaveLength(2);
  });

  it('pages() respects maxPages', async () => {
    const m = mockFetch(json(page(1, 12, 'c2_xxxxxxxxxxxxxxxx')), json(page(13, 12, 'c3_xxxxxxxxxxxxxxxx')));
    const klupt = new Klupt({ apiKey: 'kd_test_x', fetch: m.fetch });
    const seen = [];
    for await (const p of klupt.posts.pages('nasa', { maxPages: 1 })) seen.push(p.meta.request_id);
    expect(seen).toHaveLength(1);
    expect(m.calls).toHaveLength(1);
  });

  it('keyless lists iterate too', async () => {
    const m = mockFetch(json({ data: [{ id: '1' }, { id: '2' }], pagination: { next_cursor: null, has_more: false }, meta: meta() }));
    const klupt = new Klupt({ apiKey: 'kd_test_x', fetch: m.fetch });
    const ids = [];
    for await (const a of klupt.audioTrending.iterate()) ids.push(a.id);
    expect(ids).toEqual(['1', '2']);
  });
});

describe('errors', () => {
  const cases: Array<[number, string, unknown]> = [
    [401, 'invalid_api_key', AuthenticationError],
    [402, 'insufficient_credits', InsufficientCreditsError],
    [403, 'private_account', PermissionDeniedError],
    [404, 'user_not_found', NotFoundError],
  ];
  for (const [status, code, Cls] of cases) {
    it(`maps ${status} ${code} without retrying`, async () => {
      const m = mockFetch(json(errorBody(code, 'nope'), status, { 'x-request-id': 'req_err' }));
      const klupt = new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch });
      const err = await klupt.profile('nasa').catch((e) => e);
      expect(err).toBeInstanceOf(Cls as never);
      expect(err.status).toBe(status);
      expect(err.code).toBe(code);
      expect(err.requestId).toBe('req_err');
      expect(err.message).toBe('nope');
      expect(m.calls).toHaveLength(1);
    });
  }

  it('retries 429 after Retry-After, then succeeds', async () => {
    vi.useFakeTimers();
    try {
      const m = mockFetch(json(errorBody('rate_limited'), 429, { 'retry-after': '1' }), json({ data: { id: '1' }, meta: meta() }));
      const klupt = new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch });
      const p = klupt.profile('nasa');
      await vi.advanceTimersByTimeAsync(999);
      expect(m.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(300);
      const res = await p;
      expect(res.data).toEqual({ id: '1' });
      expect(m.calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries 502/503 with backoff and gives up after maxRetries', async () => {
    const m = mockFetch(json(errorBody('upstream_unavailable'), 502), json(errorBody('service_busy'), 503));
    const klupt = new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch, maxRetries: 2 });
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const err = await klupt.following('nasa').catch((e) => e);
    expect(err).toBeInstanceOf(ServerError);
    expect(err.code).toBe('service_busy');
    expect(m.calls).toHaveLength(3);
  });

  it('does not retry a monthly key cap 429', async () => {
    const m = mockFetch(json(errorBody('key_quota_exceeded'), 429));
    const err = await new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch }).profile('nasa').catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(m.calls).toHaveLength(1);
  });

  it('does not wait longer than maxRetryAfter', async () => {
    const m = mockFetch(json(errorBody('rate_limited'), 429, { 'retry-after': '120' }));
    const err = await new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch }).profile('nasa').catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(120);
    expect(m.calls).toHaveLength(1);
  });

  it('wraps network failures in KluptConnectionError after retries', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const m = mockFetch(new TypeError('fetch failed'));
    const err = await new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch, maxRetries: 1 }).profile('nasa').catch((e) => e);
    expect(err).toBeInstanceOf(KluptConnectionError);
    expect(err.code).toBe('connection_error');
    expect(m.calls).toHaveLength(2);
  });

  it('times out with KluptTimeoutError', async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const err = await new Klupt({ apiKey: 'kd_live_x', fetch: hang, timeout: 20, maxRetries: 0 }).profile('nasa').catch((e) => e);
    expect(err).toBeInstanceOf(KluptTimeoutError);
    expect(err.code).toBe('timeout');
  });

  it('a user abort is not retried and rethrows the abort', async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const ac = new AbortController();
    const p = new Klupt({ apiKey: 'kd_live_x', fetch: hang }).profile('nasa', { signal: ac.signal }).catch((e) => e);
    ac.abort();
    const err = await p;
    expect(err.name).toBe('AbortError');
  });
});

describe('warnings', () => {
  it('passes meta.warning to onWarning once', async () => {
    const onWarning = vi.fn();
    const m = mockFetch(() => json({ data: {}, meta: meta({ warning: 'live key from a browser' }) }));
    const klupt = new Klupt({ apiKey: 'kd_live_x', fetch: m.fetch, onWarning });
    await klupt.profile('nasa');
    await klupt.profile('nasa');
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(onWarning).toHaveBeenCalledWith('live key from a browser');
  });

  it('warns when a live key is used in a browser', () => {
    vi.stubGlobal('window', { document: {} });
    try {
      const onWarning = vi.fn();
      new Klupt({ apiKey: 'kd_live_x', fetch: mockFetch(json({})).fetch, onWarning });
      expect(onWarning).toHaveBeenCalledOnce();
      expect(onWarning.mock.calls[0][0]).toMatch(/browser/);
      onWarning.mockClear();
      new Klupt({ apiKey: 'kd_test_x', fetch: mockFetch(json({})).fetch, onWarning });
      expect(onWarning).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
