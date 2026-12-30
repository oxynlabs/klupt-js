import {
  KluptConnectionError,
  KluptError,
  KluptTimeoutError,
  AuthenticationError,
  errorFromResponse,
} from './errors.js';
import type {
  Account,
  AccountDetails,
  Audio,
  Comment,
  FollowItem,
  Hashtag,
  Highlight,
  KluptResponse,
  Media,
  MediaStats,
  Page,
  Place,
  Post,
  Profile,
  ResolveResult,
  Status,
  Story,
  User,
} from './types.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.klupt.io/v1';

export interface KluptOptions {
  /** Your API key (kd_live_... or kd_test_... for sample data). Defaults to process.env.KLUPT_API_KEY. */
  apiKey?: string;
  /** Defaults to https://api.klupt.io/v1 (or process.env.KLUPT_BASE_URL). */
  baseURL?: string;
  /** Milliseconds per attempt before giving up. Default 60000. */
  timeout?: number;
  /** Retries on 429, 5xx, timeouts and network errors, with backoff and Retry-After. Default 2. */
  maxRetries?: number;
  /** Longest Retry-After (seconds) the client will wait on its own. Longer waits throw RateLimitError. Default 30. */
  maxRetryAfter?: number;
  /** Custom fetch (tests, proxies, older runtimes). Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Extra headers on every request. */
  defaultHeaders?: Record<string, string>;
  /** Called with safety warnings (meta.warning, live key in a browser). Default console.warn. */
  onWarning?: (message: string) => void;
}

/** Per-call options, accepted by every method. */
export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  headers?: Record<string, string>;
}

/** Options for `.iterate()` and `.pages()`. */
export interface IterateOptions {
  /** Stop after this many items (`.iterate`) or this many items across pages (`.pages`). */
  limit?: number;
  /** Stop after this many pages (each page is one billed call). */
  maxPages?: number;
}

export interface FreshOption {
  /** true skips the cache (billed as a live call). */
  fresh?: boolean;
}
export interface UserRefOption {
  /** Say whether `user` is a username or an id instead of guessing from the digits. */
  by?: 'username' | 'id';
}
export interface CursorOption {
  /** `pagination.next_cursor` from the previous page. */
  cursor?: string;
}

export interface ProfileOptions extends RequestOptions, FreshOption, UserRefOption {}
export interface SingleOptions extends RequestOptions, FreshOption {}
export interface ListOptions extends RequestOptions, FreshOption, CursorOption {}
export interface UserListOptions extends ListOptions, UserRefOption {}
export interface FollowListOptions extends UserListOptions {
  /** true: ask for newest-first order. Never causes an error: check `meta.order` on each page. */
  strictOrder?: boolean;
}
export interface ReelsOptions extends UserListOptions {
  /** Default `recent`. */
  sort?: 'recent' | 'views';
}
export interface CommentsOptions extends ListOptions {
  /** Default `top`. */
  sort?: 'top' | 'newest';
}
export interface PlacePostsOptions extends ListOptions {
  /** Default `top`. */
  sort?: 'top' | 'recent';
}
export interface CommentRepliesOptions extends ListOptions {
  /** The post the comment belongs to (shortcode or id). Required. */
  post: string;
}
export interface SearchPlacesOptions extends ListOptions {
  q?: string;
  lat?: number;
  lng?: number;
}

/** A list endpoint: call it for one page, or use `.iterate()` / `.pages()` to walk the cursor. */
export interface ListMethod<T, O> {
  (key: string, options?: O): Promise<Page<T>>;
  /** Every item across pages, newest first. Fetches lazily: stopping early stops billing. */
  iterate(key: string, options?: O & IterateOptions): AsyncIterableIterator<T>;
  /** Every page, following `next_cursor` until it is null. */
  pages(key: string, options?: O & IterateOptions): AsyncIterableIterator<Page<T>>;
}

/** A list endpoint that takes no id (search, trending). */
export interface KeylessListMethod<T, O> {
  (options?: O): Promise<Page<T>>;
  iterate(options?: O & IterateOptions): AsyncIterableIterator<T>;
  pages(options?: O & IterateOptions): AsyncIterableIterator<Page<T>>;
}

type Query = Record<string, string | number | boolean | undefined>;

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
/** 429s that waiting a few seconds will not fix. */
const NO_RETRY_CODES = new Set(['key_quota_exceeded', 'too_many_bad_keys']);

const isBrowser = () =>
  typeof (globalThis as { window?: { document?: unknown } }).window !== 'undefined' &&
  typeof (globalThis as { window?: { document?: unknown } }).window?.document !== 'undefined';

function readEnv(name: string): string | undefined {
  try {
    const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    if (p?.env?.[name]) return p.env[name];
  } catch {
    /* no process */
  }
  try {
    const d = (globalThis as { Deno?: { env?: { get(n: string): string | undefined } } }).Deno;
    return d?.env?.get(name);
  } catch {
    return undefined; // Deno without --allow-env
  }
}

const enc = (v: string) => encodeURIComponent(String(v).trim());

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError(signal!));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Official client for the Klupt API: Instagram followers and following lists in
 * real newest-first order, plus profiles, posts, reels, stories and search.
 *
 * ```ts
 * const klupt = new Klupt(); // reads KLUPT_API_KEY
 * const { data } = await klupt.following('nasa');
 * console.log(data[0].username); // the account @nasa followed most recently
 * ```
 */
export class Klupt {
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly maxRetryAfter: number;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;
  private readonly onWarning: (message: string) => void;
  private readonly warned = new Set<string>();

  constructor(options: KluptOptions = {}) {
    this.apiKey = (options.apiKey ?? readEnv('KLUPT_API_KEY'))?.trim() || undefined;
    this.baseURL = (options.baseURL ?? readEnv('KLUPT_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeout = options.timeout ?? 60_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.maxRetryAfter = options.maxRetryAfter ?? 30;
    const f = options.fetch ?? (globalThis.fetch as typeof fetch | undefined);
    if (!f) throw new KluptError('No fetch available. Use Node 18+ or pass options.fetch.', { code: 'connection_error' });
    this.fetchImpl = f;
    this.defaultHeaders = options.defaultHeaders ?? {};
    this.onWarning = options.onWarning ?? ((m) => console.warn(`[klupt] ${m}`));
    if (this.apiKey?.startsWith('kd_live_') && isBrowser()) {
      this.warnOnce(
        'A live Klupt API key is being used in a browser. Anyone who opens this page can copy it and spend your credits. ' +
          'Call the API from your server and keep the key in an environment variable: https://api.klupt.io/docs/build-with-ai',
      );
    }
  }

  // ---------------------------------------------------------------- Users

  /** Profile by username or numeric id (1 credit). Accepts "nasa", "@nasa" or "25025320". */
  profile(user: string, options: ProfileOptions = {}): Promise<KluptResponse<Profile>> {
    return this.get(`/users/${enc(user)}`, { by: options.by, fresh: options.fresh }, options);
  }

  /** Profile by username (1 credit). Returns the numeric `id`: store it and send ids from then on. */
  profileByUsername(username: string, options: SingleOptions = {}): Promise<KluptResponse<Profile>> {
    return this.get(`/users/by-username/${enc(username)}`, { fresh: options.fresh }, options);
  }

  /** Profile by numeric user id (1 credit). */
  profileById(id: string, options: SingleOptions = {}): Promise<KluptResponse<Profile>> {
    return this.get(`/users/by-id/${enc(id)}`, { fresh: options.fresh }, options);
  }

  /**
   * Followers, up to 25 a page, 1 credit a page. Pass `strictOrder: true` to ask for newest first (`position: 1`
   * is the most recent follower): a page that comes back newest first costs 3 credits. `meta.order` says which order it is in.
   */
  readonly followers: ListMethod<FollowItem, FollowListOptions> = this.list(
    (u) => `/users/${enc(u)}/followers`,
    (o) => ({ by: o.by, strict_order: o.strictOrder }),
  );

  /**
   * Following, newest first: `position: 1` is the account followed most recently.
   * About 200 a page, 2 credits a page (not billed from cache).
   */
  readonly following: ListMethod<FollowItem, FollowListOptions> = this.list(
    (u) => `/users/${enc(u)}/following`,
    (o) => ({ by: o.by, strict_order: o.strictOrder }),
  );

  /** Recent posts, newest first. About 12 a page, 1 credit a page. */
  readonly posts: ListMethod<Post, UserListOptions> = this.list((u) => `/users/${enc(u)}/posts`, (o) => ({ by: o.by }));

  /** Reels of an account, newest first (or `sort: 'views'`). About 12 a page. */
  readonly reels: ListMethod<Media, ReelsOptions> = this.list(
    (u) => `/users/${enc(u)}/reels`,
    (o) => ({ by: o.by, sort: o.sort }),
  );

  /** Posts the account is tagged in. */
  readonly tagged: ListMethod<Media, UserListOptions> = this.list((u) => `/users/${enc(u)}/tagged`, (o) => ({ by: o.by }));

  /** Posts the account reposted. */
  readonly reposts: ListMethod<Media, UserListOptions> = this.list((u) => `/users/${enc(u)}/reposts`, (o) => ({ by: o.by }));

  /** Live stories (last 24 hours). */
  readonly stories: ListMethod<Story, UserListOptions> = this.list((u) => `/users/${enc(u)}/stories`, (o) => ({ by: o.by }));

  /** Story highlights of an account. Use `highlight(id)` for the stories inside one. */
  readonly highlights: ListMethod<Highlight, UserListOptions> = this.list(
    (u) => `/users/${enc(u)}/highlights`,
    (o) => ({ by: o.by }),
  );

  /** Accounts similar to this one. Up to about 80. */
  readonly related: ListMethod<User, UserListOptions> = this.list((u) => `/users/${enc(u)}/related`, (o) => ({ by: o.by }));

  /** When the account joined, its country and how many times it changed username (1 credit). */
  accountDetails(user: string, options: ProfileOptions = {}): Promise<KluptResponse<AccountDetails>> {
    return this.get(`/users/${enc(user)}/account-details`, { by: options.by, fresh: options.fresh }, options);
  }

  // ---------------------------------------------------------------- Search

  /** Search accounts by name. Up to about 40 results in total. */
  readonly searchUsers: ListMethod<User, ListOptions> = this.list(() => '/search/users', () => ({}), 'q');

  /** Find hashtags. */
  readonly searchHashtags: ListMethod<Hashtag, ListOptions> = this.list(() => '/search/hashtags', () => ({}), 'q');

  /** Find songs and original audio. */
  readonly searchAudio: ListMethod<Audio, ListOptions> = this.list(() => '/search/audio', () => ({}), 'q');

  /** Find places by name (`q`) or near a point (`lat` + `lng`). */
  readonly searchPlaces: KeylessListMethod<Place, SearchPlacesOptions> = this.keylessList(
    () => '/search/places',
    (o) => ({ q: o.q, lat: o.lat, lng: o.lng }),
  );

  // ---------------------------------------------------------------- Posts and comments

  /** One post or reel by shortcode, numeric id or instagram.com URL (1 credit). */
  post(post: string, options: SingleOptions = {}): Promise<KluptResponse<Media>> {
    return this.get(`/posts/${enc(post)}`, { fresh: options.fresh }, options);
  }

  /** Like, comment and view counts for 1 to 20 posts in one call (1 credit). */
  postStats(ids: string[] | string, options: SingleOptions = {}): Promise<KluptResponse<MediaStats[]>> {
    const list = Array.isArray(ids) ? ids.join(',') : ids;
    return this.get('/posts/stats', { ids: list, fresh: options.fresh }, options);
  }

  /** Comments on a post (`sort: 'top' | 'newest'`). About 15 a page. */
  readonly postComments: ListMethod<Comment, CommentsOptions> = this.list(
    (p) => `/posts/${enc(p)}/comments`,
    (o) => ({ sort: o.sort }),
  );

  /** Accounts that liked a post. About 100 a page. */
  readonly postLikers: ListMethod<User, ListOptions> = this.list((p) => `/posts/${enc(p)}/likers`, () => ({}));

  /** Replies to a comment. `post` (the post it belongs to) is required. */
  readonly commentReplies: ListMethod<Comment, CommentRepliesOptions> = this.list(
    (c) => `/comments/${enc(c)}/replies`,
    (o) => ({ post: o?.post }),
  );

  /** Accounts that liked a comment. */
  readonly commentLikers: ListMethod<User, ListOptions> = this.list((c) => `/comments/${enc(c)}/likers`, () => ({}));

  // ---------------------------------------------------------------- Stories and highlights

  /** One story by numeric id (1 credit). */
  story(id: string, options: SingleOptions = {}): Promise<KluptResponse<Story>> {
    return this.get(`/stories/${enc(id)}`, { fresh: options.fresh }, options);
  }

  /** The stories inside a highlight. */
  readonly highlight: ListMethod<Story, ListOptions> = this.list((h) => `/highlights/${enc(h)}`, () => ({}));

  // ---------------------------------------------------------------- Hashtags, places, audio

  /** A hashtag and its post count (1 credit). With or without #. */
  hashtag(tag: string, options: SingleOptions = {}): Promise<KluptResponse<Hashtag>> {
    return this.get(`/hashtags/${enc(tag)}`, { fresh: options.fresh }, options);
  }

  /** Top posts for a hashtag. */
  readonly hashtagPosts: ListMethod<Media, ListOptions> = this.list((t) => `/hashtags/${enc(t)}/posts`, () => ({}));

  /** A place: name, category, address, contact (1 credit). */
  place(id: string, options: SingleOptions = {}): Promise<KluptResponse<Place>> {
    return this.get(`/places/${enc(id)}`, { fresh: options.fresh }, options);
  }

  /** Top or recent posts tagged at a place. */
  readonly placePosts: ListMethod<Media, PlacePostsOptions> = this.list(
    (p) => `/places/${enc(p)}/posts`,
    (o) => ({ sort: o.sort }),
  );

  /** A song or original audio (1 credit). */
  audio(id: string, options: SingleOptions = {}): Promise<KluptResponse<Audio>> {
    return this.get(`/audio/${enc(id)}`, { fresh: options.fresh }, options);
  }

  /** Reels that use an audio. */
  readonly audioReels: ListMethod<Media, ListOptions> = this.list((a) => `/audio/${enc(a)}/reels`, () => ({}));

  /** Trending audio on Reels. */
  readonly audioTrending: KeylessListMethod<Audio, ListOptions> = this.keylessList(() => '/audio/trending', () => ({}));

  // ---------------------------------------------------------------- Utilities

  /** Instagram URL to type and ids. Parsed by the API, never billed. */
  resolve(url: string, options: RequestOptions = {}): Promise<KluptResponse<ResolveResult>> {
    return this.get('/resolve', { url }, options);
  }

  /** Your plan, credit balance, limits and this key's monthly spend. Never billed; a good health check. */
  account(options: RequestOptions = {}): Promise<KluptResponse<Account>> {
    return this.get('/account', {}, options);
  }

  /** Service status. Needs no key. */
  status(options: RequestOptions = {}): Promise<{ data: Status }> {
    return this.get('/status', {}, options, false);
  }

  // ---------------------------------------------------------------- Core

  /** GET any v1 path (e.g. a route added after this version). Query values of undefined are dropped. */
  async get<T = unknown>(path: string, query: Query = {}, options: RequestOptions = {}, auth = true): Promise<T> {
    const url = new URL(this.baseURL + (path.startsWith('/') ? path : `/${path}`));
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));

    if (auth && !this.apiKey) {
      throw new AuthenticationError(
        'No Klupt API key. Set the KLUPT_API_KEY environment variable or pass new Klupt({ apiKey }). Get a key at https://api.klupt.io/signup',
        { status: 401, code: 'missing_api_key' },
      );
    }
    const headers: Record<string, string> = { Accept: 'application/json', ...this.defaultHeaders, ...options.headers };
    if (auth && this.apiKey) headers['X-Api-Key'] = this.apiKey;
    if (!isBrowser()) headers['User-Agent'] = `klupt-js/${VERSION}`;

    const maxRetries = options.maxRetries ?? this.maxRetries;
    const timeout = options.timeout ?? this.timeout;
    for (let attempt = 0; ; attempt++) {
      const canRetry = attempt < maxRetries;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeout);
      const onUserAbort = () => controller.abort(options.signal?.reason);
      if (options.signal?.aborted) throw abortError(options.signal);
      options.signal?.addEventListener('abort', onUserAbort, { once: true });

      let res: Response;
      let text: string;
      try {
        res = await this.fetchImpl(url.toString(), { method: 'GET', headers, signal: controller.signal });
        text = await res.text();
      } catch (e) {
        if (options.signal?.aborted) throw abortError(options.signal);
        const err = timedOut
          ? new KluptTimeoutError(`Klupt API request timed out after ${timeout} ms`, { code: 'timeout', cause: e })
          : new KluptConnectionError(`Could not reach the Klupt API: ${(e as Error)?.message ?? e}`, { code: 'connection_error', cause: e });
        if (canRetry) {
          await sleep(this.backoff(attempt), options.signal);
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onUserAbort);
      }

      let body: unknown = undefined;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }

      if (res.ok) {
        const warning = (body as { meta?: { warning?: unknown } } | undefined)?.meta?.warning;
        if (typeof warning === 'string') this.warnOnce(warning);
        if (body === undefined) {
          throw new KluptError('The Klupt API sent an answer that is not JSON.', {
            status: res.status,
            code: 'internal_error',
            requestId: res.headers.get('x-request-id'),
            headers: res.headers,
          });
        }
        return body as T;
      }

      const err = errorFromResponse(res.status, body, res.headers);
      const retryable = RETRYABLE_STATUS.has(res.status) && !NO_RETRY_CODES.has(String(err.code));
      const tooLong = err.retryAfter !== undefined && err.retryAfter > this.maxRetryAfter;
      if (canRetry && retryable && !tooLong) {
        const wait = err.retryAfter !== undefined ? err.retryAfter * 1000 + Math.random() * 250 : this.backoff(attempt);
        await sleep(wait, options.signal);
        continue;
      }
      throw err;
    }
  }

  /** Exponential backoff with jitter: about 0.5 s, 1 s, 2 s ... capped at 8 s. */
  private backoff(attempt: number): number {
    const base = Math.min(500 * 2 ** attempt, 8000);
    return base * (0.5 + Math.random() * 0.5);
  }

  private warnOnce(message: string) {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    try {
      this.onWarning(message);
    } catch {
      /* never let a warning handler break a call */
    }
  }

  /**
   * Builds a list method. `keyParam` set: the key goes in the query (search `q`), not the path.
   */
  private list<T, O extends ListOptions>(
    path: (key: string) => string,
    extra: (o: O) => Query,
    keyParam?: string,
  ): ListMethod<T, O> {
    const fetchPage = (key: string, o: O = {} as O): Promise<Page<T>> =>
      this.get<Page<T>>(path(key), { ...(keyParam ? { [keyParam]: key } : {}), ...extra(o), cursor: o.cursor, fresh: o.fresh }, o);
    const pages = (key: string, o: O & IterateOptions = {} as O & IterateOptions) => this.walk((cursor) => fetchPage(key, { ...o, cursor }), o);
    const iterate = (key: string, o: O & IterateOptions = {} as O & IterateOptions) => this.items(pages(key, o), o.limit);
    return Object.assign(fetchPage, { pages, iterate });
  }

  private keylessList<T, O extends ListOptions>(path: () => string, extra: (o: O) => Query): KeylessListMethod<T, O> {
    const fetchPage = (o: O = {} as O): Promise<Page<T>> =>
      this.get<Page<T>>(path(), { ...extra(o), cursor: o.cursor, fresh: o.fresh }, o);
    const pages = (o: O & IterateOptions = {} as O & IterateOptions) => this.walk((cursor) => fetchPage({ ...o, cursor }), o);
    const iterate = (o: O & IterateOptions = {} as O & IterateOptions) => this.items(pages(o), o.limit);
    return Object.assign(fetchPage, { pages, iterate });
  }

  private async *walk<T>(
    fetchPage: (cursor: string | undefined) => Promise<Page<T>>,
    o: CursorOption & IterateOptions,
  ): AsyncIterableIterator<Page<T>> {
    let cursor = o.cursor;
    let pages = 0;
    let rows = 0;
    while (true) {
      if (o.maxPages !== undefined && pages >= o.maxPages) return;
      if (o.limit !== undefined && rows >= o.limit) return;
      const page = await fetchPage(cursor);
      pages++;
      rows += page.data?.length ?? 0;
      yield page;
      const next = page.pagination?.next_cursor;
      if (!next || page.pagination?.has_more === false) return;
      cursor = next;
    }
  }

  private async *items<T>(pages: AsyncIterableIterator<Page<T>>, limit?: number): AsyncIterableIterator<T> {
    let n = 0;
    if (limit !== undefined && limit <= 0) return;
    for await (const page of pages) {
      for (const item of page.data ?? []) {
        yield item;
        if (limit !== undefined && ++n >= limit) return;
      }
    }
  }
}

