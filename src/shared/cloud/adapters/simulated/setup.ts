// SPDX-License-Identifier: MIT
// The simulated cloud's side of opening set-up, as ai-cloud's (the app API 1.19, Opening set-up;
// the cloud link 3.16, Opening set-up): which devices open set-up on request, what the app reads
// of a device's set-up, and the request, which the cloud relays as it relays an update request.
import type * as App from '@/src/shared/protocols/generated/app';

import type { Context } from './context';
import type { Device, SetupAnswer } from './model';
import { answerWithin, countRelay, NOT_SUPPORTED, speaksSince } from './updates';
import { problem, typed } from './wire';

// The cloud link that carries the request and the device's `setup` (3.16, Opening set-up).
const SETUP_SINCE = [3, 16] as const;

/** The device's `setup` as the app reads it, from a device that opens set-up on request, whether
 *  it is connected or not (the app API 1.19, Reading a home's devices: `setup`): one whose latest
 *  session is of the cloud link 3.16 or later, and whose latest hello carries `setup`, which only
 *  such a device sends (the app API 1.23). */
export function setupAnswer(device: Device): App.DeviceSetup | undefined {
  const { setup } = device;
  return setup !== undefined && speaksSince(device.sessionLink, SETUP_SINCE)
    ? { open: setup }
    : undefined;
}

/** Whether `device` opens set-up on request. */
function opensSetup(device: Device): boolean {
  return setupAnswer(device) !== undefined;
}

/**
 * Relay `setup.open` to the device, for `accountId`, as the cloud relays an update request: what
 * it knows first, `device_unsupported`, then `device_not_connected`, then `429` past the rates of
 * the requests relayed (the app API 1.22), and then the device's answer, within
 * `device_answer_timeout`, `504` past it. Its answer sets its `setup` whenever it comes, as every
 * `device.changed` does.
 */
export async function relaySetup(
  context: Context,
  accountId: string,
  device: Device,
): Promise<void> {
  if (!opensSetup(device)) {
    throw typed('device_unsupported', 'the device does not open set-up on request');
  }
  const { session } = device;
  if (session === undefined) throw typed('device_not_connected', 'the device is not connected');
  countRelay(context, accountId, device);
  const asked: Promise<SetupAnswer> = session.openSetup?.() ?? notSupported();
  const answered = asked.then((answer) => {
    if ('setup' in answer) device.setup = answer.setup.open;
    return answer;
  });
  const answer = await answerWithin(context, answered);
  if (answer === undefined) throw problem(504, 'the device did not answer in time');
  if ('setup' in answer) return;
  if (answer.error === NOT_SUPPORTED) {
    throw typed('device_unsupported', 'the device does not open set-up on request');
  }
  throw problem(502, 'the device answered with an error that the app API does not name');
}

async function notSupported(): Promise<SetupAnswer> {
  return { error: NOT_SUPPORTED };
}
