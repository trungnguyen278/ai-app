// SPDX-License-Identifier: MIT
// The simulated cloud's side of Drop In, as ai-cloud's (the app API 1.17, Dropping in; the cloud
// link 3.15, Drop In): the service's switch, which devices take one, what the app reads of a
// device's setting, and the change to it that the cloud relays as it relays an update request.
import type * as App from '@/src/shared/protocols/generated/app';

import type { Context } from './context';
import type { Device, DropInAnswer, State } from './model';
import { answerWithin, NOT_SUPPORTED, speaksSince } from './updates';
import { problem, typed } from './wire';

// The cloud link that carries Drop In (3.15, Drop In), and the safety class whose allowing lets
// a device take one (Capabilities; SEC-8).
const DROP_IN_SINCE = [3, 15] as const;
const PRIVACY = 'privacy';

/** Whether `device` takes Drop Ins: its latest hello speaks the cloud link 3.15 or later, and
 *  carries `drop_in`, which only a device that takes them sends. */
export function takesDropIn(device: Device): boolean {
  return device.dropIn !== undefined && speaksSince(device.link, DROP_IN_SINCE);
}

/** The device's `drop_in` as the app reads it: only while the service allows Drop In, from a
 *  device that takes them (Reading a home's devices). */
export function dropInAnswer(state: State, device: Device): App.DeviceDropIn | undefined {
  const { dropIn } = device;
  if (!state.dropInService || dropIn === undefined || !takesDropIn(device)) return undefined;
  return { on: dropIn.on, allowed: (device.allowedClasses ?? []).includes(PRIVACY) };
}

/**
 * Relay the setting `on` to the device, as the cloud relays an update request: what it knows
 * first, `drop_in_unavailable`, then `device_not_connected`, and then the device's answer,
 * within `device_answer_timeout`, `504` past it. Its answer sets its `drop_in` whenever it
 * comes, as every `device.changed` does (the app API 1.17, Dropping in: Its setting).
 */
export async function relayDropIn(context: Context, device: Device, on: boolean): Promise<void> {
  if (!context.state.dropInService || !takesDropIn(device)) {
    throw typed('drop_in_unavailable', 'the service or the device takes no Drop In');
  }
  const { session } = device;
  if (session === undefined) throw typed('device_not_connected', 'the device is not connected');
  const asked: Promise<DropInAnswer> = session.configureDropIn?.(on) ?? notSupported();
  const answered = asked.then((answer) => {
    if ('drop_in' in answer && device.dropIn !== undefined) {
      device.dropIn = { on: answer.drop_in.on };
    }
    return answer;
  });
  const answer = await answerWithin(context, answered);
  if (answer === undefined) throw problem(504, 'the device did not answer in time');
  if ('drop_in' in answer) return;
  if (answer.error === NOT_SUPPORTED) {
    throw typed('drop_in_unavailable', 'the device takes no Drop In');
  }
  throw problem(502, 'the device answered with an error that the app API does not name');
}

async function notSupported(): Promise<DropInAnswer> {
  return { error: NOT_SUPPORTED };
}
