// SPDX-License-Identifier: MIT
// The simulated cloud gives a device's `drop_in`, `setup`, update fields and `actions` by the
// version of its latest session on the cloud link, and, while the device is `required`, and so has
// no session, its update fields and `actions` by its latest hello, which it refused (the app API
// 1.23, Reading a home's devices; ai-platform ADR-0035). It begins each session itself, at the
// version of its hello.
import type { DeviceHello } from '@/src/shared/cloud';

import type { Body } from './simulated';
import { ACTIONS, UPDATE, UPDATING, withRobot } from './updating';

/** A robot of the cloud link 3.16 that updates itself, takes Drop Ins and opens set-up on
 *  request. */
const EVERYTHING: DeviceHello = {
  ...UPDATING,
  link: '3.16',
  drop_in: { on: true },
  allowed_classes: ['informational', 'privacy'],
  setup: { open: false },
};

const update = (device: Body) => device.update as Body;

/** The robot, its software below the lowest that the cloud allows for it from now on. */
async function refusing() {
  const sim = await withRobot();
  sim.cloud.allowDropIn(true);
  sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
  return sim;
}

test('a device whose only hello the cloud refused: its update fields and actions by that hello, and neither drop_in nor setup, which no session brought', async () => {
  const sim = await refusing();
  expect(sim.hello(EVERYTHING)).toBe('update_required');
  const read = await sim.read();
  expect(read.update).toMatchObject({ required: true, actions: ACTIONS });
  expect(update(read).channel).toBe(UPDATING.update?.channel);
  expect('drop_in' in read).toBe(false);
  expect('setup' in read).toBe(false);
  // Once a hello opens a session, the device gives them.
  sim.cloud.setLowest('robot', 'concept-v0', undefined);
  expect(sim.hello(EVERYTHING)).toBe('hello');
  const opened = await sim.read();
  expect(opened.drop_in).toEqual({ on: true, allowed: true });
  expect(opened.setup).toEqual({ open: false });
  expect(update(opened).actions).toEqual(ACTIONS);
});

test("a device refused after a session of an older version: its update fields and actions by the refused hello while it is required, by the session's version once it is not", async () => {
  const sim = await withRobot();
  sim.cloud.allowDropIn(true);
  // A session of 3.8, which takes no update request.
  expect(sim.hello({ ...EVERYTHING, link: '3.8' })).toBe('hello');
  expect('actions' in update(await sim.read())).toBe(false);
  sim.cloud.disconnectDevice(sim.robot.key);
  sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
  // A hello of 3.16, its software still below the lowest.
  expect(sim.hello(EVERYTHING)).toBe('update_required');
  const required = await sim.read();
  expect(required.update).toMatchObject({ required: true, actions: ACTIONS });
  expect('drop_in' in required).toBe(false);
  expect('setup' in required).toBe(false);
  expect(update(required).channels).toEqual(UPDATE.channels);
  // No longer required, with no session since that of 3.8: no requests until its next one, and
  // only the update fields of 3.8, without the refused hello's `channels`, which come from 3.9.
  sim.cloud.setLowest('robot', 'concept-v0', undefined);
  const after = await sim.read();
  expect(after.update).toEqual({
    required: false,
    channel: UPDATE.channel,
    automatic: UPDATE.automatic,
  });
  const asked = await sim.ask('installUpdate', { version: '0.8.0' });
  expect([asked.status, asked.body.type]).toEqual([409, '/app/v1/problems/device_unsupported']);
});
