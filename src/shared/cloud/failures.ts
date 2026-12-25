// SPDX-License-Identifier: MIT
// What a person is told when a request to the cloud fails: a message of the catalogs, chosen by
// what happened, never by the cloud's own words (the app API, Errors).
import { Refused, Unavailable } from './errors';
import { Unreachable } from './transport';

// RFC 6585, 4: a request past a rate.
const TOO_MANY_REQUESTS = 429;
const SECONDS_IN_A_MINUTE = 60;
const SECONDS_IN_AN_HOUR = 3600;

/** The catalog's message for `error`. */
export function failureMessage(error: unknown): string {
  if (error instanceof Unreachable) return 'cloud.unreachable';
  if (error instanceof Unavailable) return 'cloud.unavailable';
  if (error instanceof Refused && error.status === TOO_MANY_REQUESTS) return 'cloud.busy';
  return 'cloud.failed';
}

/** A wait before a request that the cloud relays to a device is made again: its seconds, as the
 *  cloud said them, and when it ends, in milliseconds since 1970. */
export interface RelayWait {
  seconds: number;
  until: number;
}

/**
 * The wait that `error` asks for, from `now` in milliseconds: a `429` past a rate of the requests
 * relayed, with its `Retry-After`, which the cloud answers before it asks the device, so that
 * nothing reached it (the app API 1.22, How often a device is asked); undefined for any other
 * outcome, and for one that asks for no time, which `failureMessage` says.
 */
export function relayWait(error: unknown, now: number): RelayWait | undefined {
  if (!(error instanceof Refused) || error.status !== TOO_MANY_REQUESTS) return undefined;
  const seconds = error.retryAfter;
  if (seconds === undefined || seconds <= 0) return undefined;
  return { seconds, until: now + seconds * 1000 };
}

/** Whether `error` asks for a wait before the request is made again (`relayWait`), which a page
 *  says in place of the failure. */
export function asksToWait(error: unknown): boolean {
  return relayWait(error, 0) !== undefined;
}

/**
 * The catalog's message for a wait of `seconds`, which names no one, since one `429` serves the
 * rate of the person and the rate of the device alike, and the count that it takes: in seconds
 * under a minute, then in minutes under an hour, then in hours, rounded up, as Android's lock
 * screen says a timeout of a minute or longer in minutes ("Try again in 30 minutes instead of Try
 * again in 1800 seconds", source.android.com, Rate limiting, last updated 2026-12-16, read
 * 2026-12-25).
 */
export function waitMessage(seconds: number): { id: string; count: number } {
  if (seconds < SECONDS_IN_A_MINUTE) return { id: 'cloud.wait.seconds', count: seconds };
  if (seconds < SECONDS_IN_AN_HOUR) {
    return { id: 'cloud.wait.minutes', count: Math.ceil(seconds / SECONDS_IN_A_MINUTE) };
  }
  return { id: 'cloud.wait.hours', count: Math.ceil(seconds / SECONDS_IN_AN_HOUR) };
}
