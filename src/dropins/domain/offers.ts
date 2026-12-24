// SPDX-License-Identifier: MIT
// Which devices the app offers a Drop In on, and what it says of how one went (the app API 1.17,
// Dropping in).
import { Refused, Unavailable, type ProblemCode } from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

/** Whether the app offers a Drop In on a device, or why not: its setting is off, its owner does
 *  not allow its `privacy` class, or it is offline. */
export type Offer = 'ready' | 'off' | 'not_allowed' | 'offline';

/**
 * The offer of a Drop In on `device`, or undefined for a device that takes none, or while the
 * service allows none: the cloud gives `drop_in` only then. The app offers one on a device whose
 * `on` and `allowed` are both true, and otherwise says which is off; it does not know whether the
 * device is muted, which the device's refusal says.
 */
export function offerOf(device: App.Device): Offer | undefined {
  const { drop_in } = device;
  if (drop_in === undefined) return undefined;
  if (!drop_in.on) return 'off';
  if (!drop_in.allowed) return 'not_allowed';
  return device.connected ? 'ready' : 'offline';
}

/** The cloud's refusals of a start that the app names, each with its own message. */
const REFUSALS: readonly ProblemCode[] = [
  'drop_in_not_allowed',
  'device_busy',
  'device_not_connected',
  'drop_in_unavailable',
];

/**
 * The message, of `dropins.refused.`, for a start that `error` met, or undefined for one that the
 * cloud's own failures say (`failureMessage`): a refusal that the cloud names; `timeout`, when
 * the device neither joined nor refused in time and the cloud ended it (504); `failed`, when the
 * device answered with an error that the app API does not name (502).
 */
export function refusalOf(error: unknown): string | undefined {
  if (error instanceof Refused) return REFUSALS.find((code) => error.is(code));
  if (error instanceof Unavailable && error.status === GATEWAY_TIMEOUT) return 'timeout';
  if (error instanceof Unavailable && error.status === BAD_GATEWAY) return 'failed';
  return undefined;
}

// The statuses of a start that the device did not answer, or answered wrong (Starting one).
const BAD_GATEWAY = 502;
const GATEWAY_TIMEOUT = 504;

/** The reasons of the cloud link's `conversation.end` that the app says apart; any other, the
 *  reason `user` among them, it shows as an end (The records). */
const REASONS: ReadonlyMap<string, string> = new Map([
  ['muted', 'muted'],
  ['longest', 'longest'],
  ['not_allowed', 'not_allowed'],
  ['no_person', 'lost'],
  ['media_lost', 'lost'],
]);

/** The message, of `dropins.ended.`, for a Drop In that ended with `reason`. */
export function endOf(reason: string | undefined): string {
  return (reason === undefined ? undefined : REASONS.get(reason)) ?? 'user';
}
