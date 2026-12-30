/**
 * Response types for the Klupt API (https://api.klupt.io/openapi.json, OpenAPI 3.1).
 * Field names match the JSON the API sends (snake_case).
 */

/** An Instagram account as it appears in lists and search results. */
export interface User {
  /** Instagram user id. A string because it can exceed 2^53. */
  id: string;
  username: string;
  full_name: string;
  is_private: boolean;
  is_verified: boolean;
  profile_pic_url: string;
}

/** A row of a followers or following list. */
export interface FollowItem extends User {
  /** 1 = the most recent follow. Keeps counting across pages. */
  position: number;
}

/** The full public profile. */
export interface Profile extends User {
  biography: string;
  external_url: string | null;
  category: string | null;
  is_business: boolean;
  profile_pic_url_hd: string;
  counts: { followers: number; following: number; posts: number };
}

export interface Counts {
  likes: number | null;
  comments: number | null;
  views: number | null;
}

/** A post from GET /v1/users/{user}/posts. */
export interface Post {
  id: string;
  shortcode: string;
  url: string;
  /** ISO 8601 date-time. */
  taken_at: string | null;
  media_type: 'photo' | 'video' | 'carousel';
  caption: string;
  counts: Counts;
  thumbnail_url: string;
}

/** A post, reel or carousel (reels, tagged, reposts, hashtag, place and audio feeds, single posts). */
export interface Media {
  id: string;
  shortcode: string;
  url: string;
  taken_at: string | null;
  media_type: 'photo' | 'video' | 'carousel' | 'reel';
  caption: string;
  counts: Counts;
  thumbnail_url: string;
  video_url: string | null;
  duration_seconds: number | null;
  owner: User | null;
  location: { id: string; name: string } | null;
  audio: { id: string; title: string; artist: string } | null;
  carousel: Array<{ media_type: string; thumbnail_url: string; video_url: string | null }> | null;
}

export interface MediaStats {
  id: string;
  shortcode: string;
  counts: Counts;
}

export interface Story {
  id: string;
  taken_at: string | null;
  expires_at: string | null;
  media_type: 'photo' | 'video';
  thumbnail_url: string;
  video_url: string | null;
  duration_seconds: number | null;
  owner: User | null;
}

export interface Highlight {
  id: string;
  title: string;
  item_count: number | null;
  cover_url: string;
}

export interface Comment {
  id: string;
  text: string;
  created_at: string | null;
  like_count: number | null;
  reply_count: number | null;
  author: User | null;
}

export interface Hashtag {
  id: string;
  name: string;
  post_count: number | null;
}

export interface Place {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  website: string | null;
}

export interface Audio {
  id: string;
  title: string;
  artist: string;
  is_original: boolean;
  duration_seconds: number | null;
  reel_count: number | null;
  cover_url: string;
}

export interface AccountDetails {
  /** Month and year, e.g. "June 2017". */
  joined: string | null;
  country: string | null;
  is_verified: boolean;
  former_username_count: number | null;
}

/** Your plan, balance and limits (GET /v1/account, never billed). */
export interface Account {
  plan: 'payg' | 'starter' | 'growth' | 'scale';
  pricing_version?: number;
  status?: string;
  credits: { total: number; paid?: number; plan_allowance: number; prepaid: number };
  limits: { requests_per_second: number; concurrent_requests: number };
  key: {
    prefix: string;
    name: string;
    mode: 'live' | 'test';
    monthly_credit_limit: number | null;
    credits_used_this_month: number;
  };
}

/** What an Instagram URL points at (GET /v1/resolve, never billed). */
export interface ResolveResult {
  type: 'user' | 'post' | 'story' | 'highlight' | 'hashtag' | 'place' | 'audio';
  id?: string | null;
  shortcode?: string;
  shortcode_from_id?: string;
  username?: string;
  name?: string;
  /** The API path to fetch it, e.g. "/v1/posts/C0abc123". */
  api: string;
}

/** Service status (GET /v1/status, no key needed). */
export interface Status {
  status: string;
  sources?: Array<{ name: string; state: string }>;
}

export interface Pagination {
  /** Pass back as `cursor` for the next page. `null` = last page. Opaque: never build or edit it. */
  next_cursor: string | null;
  has_more: boolean;
  /** Rows on this page. */
  page_size?: number;
}

/** Sent with every successful answer. */
export interface Meta {
  request_id: string;
  /** true when the answer came from the cache (cached answers are not billed). */
  cached: boolean;
  cache_age_seconds: number;
  /** What this call cost: 1 credit (2 for a following page, 3 for a followers page asked for and returned newest first), 0 for a cache hit, sandbox keys and errors. */
  credits_charged: number;
  credits_remaining: number;
  /** Present when part of credits_charged paid for looking up a username. Send the numeric id to skip it. */
  lookup_credits?: number;
  /** Present on kd_test_ keys: sample data. */
  sandbox?: boolean;
  /** Present when the integration does something unsafe, e.g. a live key sent from a browser. Read it. */
  warning?: string;
}

export interface ListMeta extends Meta {
  /** Follow lists only. `newest_first` = Instagram's real reverse-chronological order. */
  order?: 'newest_first' | 'unspecified';
  /** The profile hides this list: the page is empty, the list is not. */
  list_hidden?: boolean;
}

/** A single-object answer. */
export interface KluptResponse<T> {
  data: T;
  meta: Meta;
}

/** One page of a list. */
export interface Page<T> {
  data: T[];
  pagination: Pagination;
  meta: ListMeta;
}

export type ErrorCode =
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'too_many_bad_keys'
  | 'account_suspended'
  | 'account_closed'
  | 'account_rejected'
  | 'account_not_approved'
  | 'promo_limit'
  | 'insufficient_credits'
  | 'key_quota_exceeded'
  | 'rate_limited'
  | 'promo_rate_limited'
  | 'concurrency_limited'
  | 'ip_not_allowed'
  | 'purchase_locked'
  | 'invalid_request'
  | 'invalid_cursor'
  | 'user_not_found'
  | 'private_account'
  | 'order_unavailable'
  | 'upstream_unavailable'
  | 'upstream_timeout'
  | 'service_busy'
  | 'not_found'
  | 'unauthorized'
  | 'forbidden'
  | 'internal_error'
  // Client-side codes (no HTTP answer): network failure or timeout.
  | 'connection_error'
  | 'timeout';

/** The JSON body of an error answer. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    request_id: string | null;
    docs?: string;
    details?: Record<string, unknown>;
  };
  meta?: { request_id: string | null; credits_charged: 0 };
}
