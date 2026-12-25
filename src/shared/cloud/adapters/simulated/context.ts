// SPDX-License-Identifier: MIT
// What every endpoint of the simulated cloud shares: what it keeps and knows, who a request
// speaks for, the ID tokens people sign in with, pages, limits on rates, and the first answers
// that an Idempotency-Key brings back.
import type { Rate, SimulatedSettings } from '../../settings';
import type { CloudResponse } from '../../transport';
import {
  etagMatches,
  pageAfter,
  pageToken,
  type Account,
  type Clock,
  type FirstAnswer,
  type IdTokenClaims,
  type Random,
  type State,
  type Uuids,
} from './model';
import { problem, typed, unauthenticated, type Incoming } from './wire';

/**
 * Refuse a change to `what`, whose etag is now `tag`, unless it is made on that etag, as ai-cloud
 * does (the app API, Requests, `etag`): `412` if the request's `If-Match`, as apps of 1.6 send
 * it, names neither it nor any, then `409` `etag_mismatch` if `brought`, the etag in its body, is
 * another, compared as written. `If-Match` comes first, as a precondition is evaluated before the
 * content (RFC 9110, 13.2.1). A change that brings neither is made whatever the etag.
 */
export function checkEtag(
  request: Incoming,
  brought: string | undefined,
  tag: string,
  what: string,
): void {
  const ifMatch = request.header('if-match');
  if (ifMatch !== undefined && !etagMatches(ifMatch, tag)) {
    throw problem(412, `${what} changed since that If-Match`);
  }
  if (brought !== undefined && brought !== tag) {
    throw typed('etag_mismatch', `${what} changed since that etag`);
  }
}

/** The simulated cloud, as one request finds it. */
export interface Context {
  readonly state: State;
  readonly settings: SimulatedSettings;
  /** The OAuth client IDs of the apps that may sign in. */
  readonly clientIds: readonly string[];
  readonly random: Random;
  readonly ids: Uuids;
  /** Waits `seconds`, or until `signal` aborts. */
  readonly sleep: (seconds: number, signal?: AbortSignal) => Promise<void>;
  /** When the request is served, in milliseconds. */
  readonly now: number;
  /** The time, for what happens after the request is served. */
  readonly clock: Clock;
}

/** Who a request's access token speaks for: an account, in one of its sessions. */
export interface Principal {
  readonly accountId: string;
  readonly sessionId: string;
}

/** A request's Idempotency-Key, and what makes its retries recognisable. */
export interface Key {
  key: string;
  fingerprint: string;
}

// Fixed by the app API (README, Sessions): page sizes.
const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 50;
// Fixed by the app API (README, Requests): a UUID that the app makes, as a quoted string.
const IDEMPOTENCY_KEY =
  /^"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"$/;

/** An ID token that does not verify, or not for this. */
export class IdTokenRefused extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'IdTokenRefused';
  }
}

/** The account and session that the request's access token speaks for: 401 if none. */
export function authenticate(context: Context, request: Incoming): Principal {
  const header = request.header('authorization') ?? '';
  const match = /^bearer +([^ ]+)$/i.exec(header);
  const access = match === null ? undefined : context.state.accessTokens.get(match[1]);
  if (access === undefined || access.expireTime <= context.now) {
    throw unauthenticated('the access token is missing, unknown or expired');
  }
  const session = context.state.sessions.get(access.sessionId);
  if (session === undefined || session.accountId !== access.accountId) {
    throw unauthenticated('the session has ended');
  }
  if (!context.state.accounts.has(access.accountId)) {
    throw unauthenticated('the account no longer exists');
  }
  return { accountId: access.accountId, sessionId: access.sessionId };
}

/** The account that a request speaks for. */
export function accountOf(context: Context, principal: Principal): Account {
  const account = context.state.accounts.get(principal.accountId);
  if (account === undefined) throw unauthenticated('the account no longer exists');
  return account;
}

/**
 * A provider's ID token, verified, and its nonce used: one the cloud issued, unexpired and
 * unused. Apple's needs the authorization code that came with it, which the cloud exchanges
 * for Apple's refresh token (the app API, The exchange).
 */
export function verify(
  context: Context,
  idToken: string,
  authorizationCode?: string,
): IdTokenClaims {
  const claims = unexpired(context, idToken);
  if (claims.provider === 'apple' && authorizationCode !== claims.authorizationCode) {
    throw new IdTokenRefused('Apple refuses the authorization code');
  }
  return withNonceUsed(context, claims);
}

/** The claims of an ID token that the cloud issued and that has not expired. */
function unexpired(context: Context, idToken: string): IdTokenClaims {
  const claims = context.state.idTokens.get(idToken);
  if (claims === undefined || claims.expireTime <= context.now) {
    throw new IdTokenRefused('the ID token does not verify, or has expired');
  }
  return claims;
}

/** `claims`, once their nonce is used: one the cloud issued, unexpired and unused. */
function withNonceUsed(context: Context, claims: IdTokenClaims): IdTokenClaims {
  const expiry = context.state.nonces.get(claims.nonce);
  context.state.nonces.delete(claims.nonce);
  if (expiry === undefined || expiry <= context.now) {
    throw new IdTokenRefused("the ID token's nonce is unknown, used or expired");
  }
  return claims;
}

/**
 * An ID token for what a phone left unlocked must not be enough for (the app API, Deleting
 * it, and Identities): it verifies, it was issued within `recent_sign_in`, and it is one of
 * `account`'s identities. 403 `recent_sign_in_required` otherwise. Apple's needs no
 * authorization code: the cloud keeps Apple's refresh token for an identity that is the
 * account's already (the app API, Identities), and ai-cloud's check reads none.
 */
export function recentSignIn(context: Context, account: Account, idToken: string): IdTokenClaims {
  let claims: IdTokenClaims;
  try {
    claims = withNonceUsed(context, unexpired(context, idToken));
  } catch (error) {
    if (error instanceof IdTokenRefused) throw typed('recent_sign_in_required', error.message);
    throw error;
  }
  if (context.now - claims.issueTime > context.settings.recent_sign_in * 1000) {
    throw typed('recent_sign_in_required', 'the ID token was issued too long ago');
  }
  const identity = account.identities.find(
    (each) => each.provider === claims.provider && each.subject === claims.subject,
  );
  if (identity === undefined) {
    throw typed('recent_sign_in_required', "the ID token is not one of the account's identities");
  }
  return claims;
}

/** The page that a request to a list asks for: its size, and the item it starts after. */
export function pageRequest(request: Incoming): { size: number; after?: string } {
  const text = request.query.get('page_size');
  let size = PAGE_SIZE_DEFAULT;
  if (text !== undefined) {
    size = /^[0-9]+$/.test(text) ? Number(text) : 0;
    if (size < 1 || size > PAGE_SIZE_MAX) {
      throw problem(400, `page_size must be from 1 to ${PAGE_SIZE_MAX}`);
    }
  }
  const token = request.query.get('page_token');
  if (!token) return { size };
  const after = pageAfter(token);
  if (after === null) throw problem(400, 'the page token is not one this list gave');
  return { size, after };
}

/** The page of `items`, in their order, that starts after `after` and holds `size`. */
export function page<T extends { id: string }>(
  items: T[],
  size: number,
  after: string | undefined,
  newestFirst = false,
): { items: T[]; next: string } {
  const rest =
    after === undefined
      ? items
      : items.filter((item) => (newestFirst ? item.id < after : item.id > after));
  const shown = rest.slice(0, size);
  return { items: shown, next: rest.length > size ? pageToken(shown[shown.length - 1].id) : '' };
}

/** 429, with how long to wait, if `subject` has had its share of `rate`; else counts it. */
export function limitRate(context: Context, name: string, subject: string, rate: Rate): void {
  takeRates(context, [[name, subject, rate]]);
}

/**
 * Count one action against each of `rates`, a rate's name, the subject it counts for and its
 * settings, as ai-cloud's rates count it (GCRA, its shared/rates.py): each rate keeps the time
 * that its subject's next action is due at the steady rate, one every `period` / `limit`, and
 * takes an action while that time is no more than `period` ahead. The action is taken by every
 * rate, or by none: past any, it is 429, with `Retry-After` in whole seconds, rounded up, until
 * all of them would take it (RFC 9110, 10.2.3), and counts for none (the app API 1.22, How often
 * a device is asked).
 */
export function takeRates(
  context: Context,
  rates: readonly (readonly [name: string, subject: string, rate: Rate])[],
): void {
  const { now } = context;
  let wait = 0;
  const dues = rates.map(([name, subject, rate]) => {
    const key = `${name}\n${subject}`;
    const period = rate.period * 1000;
    const next = Math.max(context.state.due.get(key) ?? now, now) + period / rate.limit;
    wait = Math.max(wait, next - period - now);
    return [key, next] as const;
  });
  if (wait > 0) {
    throw problem(429, 'too many requests', { 'retry-after': String(Math.ceil(wait / 1000)) });
  }
  for (const [key, next] of dues) context.state.due.set(key, next);
}

/** The request's Idempotency-Key: 400 if it has none, or one that is not a quoted UUID. */
export function idempotencyKey(request: Incoming): Key {
  const match = IDEMPOTENCY_KEY.exec(request.header('idempotency-key') ?? '');
  if (match === null) {
    throw problem(400, 'Idempotency-Key must be one UUID, as a quoted string');
  }
  return {
    key: match[1].toLowerCase(),
    fingerprint: [request.method, request.path, request.raw].join('\n'),
  };
}

/** The first answer to a retry, or undefined for a first request: 422 for a key that asked for
 *  something else. */
export function firstAnswer(
  context: Context,
  principal: Principal,
  key: Key,
): CloudResponse | undefined {
  const first = keptAnswer(context, principal, key);
  return first === undefined
    ? undefined
    : { ...first.response, headers: { ...first.response.headers } };
}

/** What the cloud kept of the first request with `key`, or undefined for a first request: 422
 *  for a key that asked for something else. */
export function keptAnswer(
  context: Context,
  principal: Principal,
  key: Key,
): FirstAnswer | undefined {
  const first = context.state.firstAnswers.get(`${principal.accountId}\n${key.key}`);
  const since = context.now - context.settings.idempotency_retention * 1000;
  if (first === undefined || first.createTime < since) return undefined;
  if (first.fingerprint !== key.fingerprint) {
    throw problem(422, 'this key was used for another request');
  }
  return first;
}

/** Keep `response` as the first answer to `key`, with the member it goes with, the device it
 *  shows, if any, and the Drop In it started, if any; and give it. */
export function keepFirstAnswer(
  context: Context,
  principal: Principal,
  key: Key,
  response: CloudResponse,
  memberId: string,
  deviceId?: string,
  dropInId?: string,
): CloudResponse {
  context.state.firstAnswers.set(`${principal.accountId}\n${key.key}`, {
    fingerprint: key.fingerprint,
    response: { ...response, headers: { ...response.headers } },
    memberId,
    deviceId,
    dropInId,
    createTime: context.now,
  });
  return response;
}
