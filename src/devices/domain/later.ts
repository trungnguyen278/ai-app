// SPDX-License-Identifier: MIT
// What a device's page knows of a request whose outcome may come after the cloud's answer, and
// so how long it reads the device again (the app API 1.13, Updating a device: An outcome that
// comes later, and What the answer says of the outcome; the cloud link 3.9, Update requests), and
// of a device confirmed while the cloud held it, which connects later (the app API 1.21,
// Confirming a held device).
import { Unavailable, Unreachable } from '@/src/shared/cloud';

/**
 * What the cloud's answer to a request leaves the page knowing of what comes later:
 * - `channel`: the device answered a change of its channel, and reads the new channel's file
 *   next, which may offer it a version;
 * - `unanswered`: no answer of the device's reached the page (`unknownOutcome`). The request
 *   may have reached it, or may still, whose answer sets its `update` all the same. `channel` is
 *   the channel that the request asked for, if it did.
 *
 * A refusal leaves nothing to come: the one read after it shows what the device reports.
 */
export type Outcome = { kind: 'channel' } | { kind: 'unanswered'; channel?: string };

/**
 * Whether `error`, which a request met instead of the device's answer, leaves its outcome
 * unknown (the app API 1.13, Updating a device: What the answer says of the outcome): the cloud's
 * `5xx`, such as `504` when the device did not answer within the cloud's wait, or no answer at
 * all, when the connection failed or the app stopped waiting. The request may have reached the
 * device, or may still. Nothing comes after a `4xx`: after the device's refusals (`409`
 * `update_unavailable`, `update_in_progress` and `unknown_channel`), which changed nothing; after
 * any other, which says that nothing reached the device, or that it takes no such request
 * (`409` `device_unsupported`, which the cloud answers too when the device answered
 * `not_supported`); and after a `404`, which says that the device left the home, whose reads
 * answer `404` too. Nor after an answer that the app cannot read (`ProtocolError`), whose status
 * says what it would with a body, or a session that has ended (`SignedOut`), which the cloud
 * refuses with a `401` before it relays anything.
 */
export function unknownOutcome(error: Error): boolean {
  return error instanceof Unavailable || error instanceof Unreachable;
}

/**
 * Whether the device did not answer within the cloud's wait, a request relayed to it (the app
 * API, Updating a device, and Dropping in: Its setting): `504`, one of the unknown outcomes.
 */
export function late(error: Error): boolean {
  return error instanceof Unavailable && error.status === 504;
}

/**
 * A while of reads, which runs from its latest start until the time after that start is up:
 * each start counts one, and the page tells the while which start's time is up.
 */
export interface While {
  started: number;
  ended: number;
}

/** The page's whiles of reads after requests, each with its own time. */
export interface Later {
  /** The device reads its new channel's file: the page says that it checks for updates. */
  checks: While;
  /** A request whose outcome is unknown may still reach the device. */
  waits: While;
  /** A device confirmed while the cloud held it, or perhaps confirmed, asks for a token again:
   *  the page reads it until it is online. */
  joins: While;
  /** The channel that such a request asked for, while `waits` runs and no read shows it yet. */
  asked?: string;
}

export type LaterEvent =
  /** The cloud answered a request: `outcome` may come later. */
  | { type: 'answered'; outcome: Outcome }
  /** The device was confirmed, or may have been: it connects later. */
  | { type: 'confirmed' }
  /** The time after the `count`th start of `which` is up. */
  | { type: 'ended'; which: 'checks' | 'waits' | 'joins'; count: number }
  /** A read shows the device on `channel`. */
  | { type: 'read'; channel: string | undefined };

export const NOTHING_LATER: Later = {
  checks: { started: 0, ended: 0 },
  waits: { started: 0, ended: 0 },
  joins: { started: 0, ended: 0 },
};

/** Whether `span` runs. */
export function runs(span: While): boolean {
  return span.started !== span.ended;
}

/** Whether the page reads the device again for something that may come later. */
export function readsLater(later: Later): boolean {
  return runs(later.checks) || runs(later.waits);
}

/**
 * Whether a read that shows the device on `channel` shows a channel change come late: the
 * request whose outcome was unknown reached it, and the device reads the channel's file now,
 * as after a change that it answered.
 */
export function movedLate(later: Later, channel: string | undefined): boolean {
  return later.asked !== undefined && channel === later.asked;
}

/**
 * What the page knows after `event`. Each while has its own time, so that one request's outcome
 * changes nothing that the page knows of another's:
 * - a channel change answered starts `checks` again, and says where the device is;
 * - a request whose outcome is unknown starts `waits` again; it keeps the channel asked before,
 *   which may still come, unless it asks for one itself;
 * - a read that shows a late channel change starts `checks` from that read, since the device
 *   reads the channel's file only once it has the request (the cloud link's update-requests.json:
 *   its answer first, with the channel, then what the channel offers);
 * - a confirmation starts `joins` again, which nothing else changes.
 */
export function nextLater(later: Later, event: LaterEvent): Later {
  switch (event.type) {
    case 'answered': {
      const { outcome } = event;
      if (outcome.kind === 'channel') {
        return { checks: start(later.checks), waits: later.waits, joins: later.joins };
      }
      return {
        checks: later.checks,
        waits: start(later.waits),
        joins: later.joins,
        asked: outcome.channel ?? later.asked,
      };
    }
    case 'confirmed':
      return { ...later, joins: start(later.joins) };
    case 'ended': {
      const span = later[event.which];
      if (span.started !== event.count) return later;
      const ended = { started: span.started, ended: span.started };
      if (event.which === 'checks') return { ...later, checks: ended };
      if (event.which === 'joins') return { ...later, joins: ended };
      // The channel asked for no longer comes: it is forgotten with its while.
      return { checks: later.checks, waits: ended, joins: later.joins };
    }
    case 'read':
      if (!movedLate(later, event.channel)) return later;
      return { checks: start(later.checks), waits: later.waits, joins: later.joins };
  }
}

function start(span: While): While {
  return { started: span.started + 1, ended: span.ended };
}
