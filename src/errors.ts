import type { ErrorBody, ErrorCode } from './types.js';

/**
 * Every error the client throws. `status` is the HTTP status (0 when no answer
 * arrived), `code` the stable `error.code`, `requestId` the id to quote to support.
 * Failed calls are never billed.
 */
export class KluptError extends Error {
  readonly status: number;
  readonly code: ErrorCode | (string & {});
  readonly requestId: string | null;
  readonly details: Record<string, unknown> | undefined;
  readonly docs: string | undefined;
  /** Seconds from the Retry-After header, when the API sent one. */
  readonly retryAfter: number | undefined;
  readonly headers: Headers | undefined;

  constructor(
    message: string,
    opts: {
      status?: number;
      code?: ErrorCode | (string & {});
      requestId?: string | null;
      details?: Record<string, unknown>;
      docs?: string;
      retryAfter?: number;
      headers?: Headers;
      cause?: unknown;
    } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = new.target.name;
    this.status = opts.status ?? 0;
    this.code = opts.code ?? 'internal_error';
    this.requestId = opts.requestId ?? null;
    this.details = opts.details;
    this.docs = opts.docs;
    this.retryAfter = opts.retryAfter;
    this.headers = opts.headers;
  }
}

/** 400: invalid parameters or cursor. Fix the request; retrying will not help. */
export class InvalidRequestError extends KluptError {}
/** 401: missing or invalid API key. */
export class AuthenticationError extends KluptError {}
/** 402: out of credits. Buy credits in the dashboard. */
export class InsufficientCreditsError extends KluptError {}
/** 403: private account, suspended account, IP not allowed, or account not approved yet. */
export class PermissionDeniedError extends KluptError {}
/** 404: no such Instagram account or object. */
export class NotFoundError extends KluptError {}
/** 429: rate, concurrency or monthly key cap reached. Not billed. */
export class RateLimitError extends KluptError {}
/** 5xx: temporarily unavailable, at capacity, or timed out upstream. Not billed; safe to retry. */
export class ServerError extends KluptError {}
/** The request never got an answer (DNS, TLS, connection reset...). */
export class KluptConnectionError extends KluptError {}
/** The request took longer than the `timeout` option. */
export class KluptTimeoutError extends KluptError {}

export function errorFromResponse(status: number, body: unknown, headers: Headers): KluptError {
  const err = (body as Partial<ErrorBody> | null)?.error;
  const requestId = err?.request_id ?? headers.get('x-request-id');
  const retryAfter = parseRetryAfter(headers.get('retry-after'));
  const opts = {
    status,
    code: err?.code ?? (status >= 500 ? 'internal_error' : 'invalid_request'),
    requestId,
    details: err?.details,
    docs: err?.docs,
    retryAfter,
    headers,
  };
  const message = err?.message ?? `Klupt API answered HTTP ${status}`;
  const Cls =
    status === 400 ? InvalidRequestError
    : status === 401 ? AuthenticationError
    : status === 402 ? InsufficientCreditsError
    : status === 403 ? PermissionDeniedError
    : status === 404 ? NotFoundError
    : status === 429 ? RateLimitError
    : status >= 500 ? ServerError
    : KluptError;
  return new Cls(message, opts);
}

/** Retry-After in seconds (number or HTTP date). */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, n);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, (at - Date.now()) / 1000);
}
