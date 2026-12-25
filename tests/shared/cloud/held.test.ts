// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the cloud link 3.17 and the app API 1.21 for a device that lost its
// data (Held for its home; Confirming a held device) where held.json does not go: which requests
// for a token it holds, what lifts a hold, what a confirmation keeps, who confirms, and what the
// app reads of a held device.
import type { DeviceHello } from '@/src/shared/cloud';

import { HELLO, Robot } from './robot';
import { SETTINGS } from './simulated';
import { UPDATE, withRobot } from './updating';

/** The hello of a robot of the cloud link 3.17, which reports nothing of its updates. */
const HOLDING: DeviceHello = { ...HELLO, software: '0.11.0', link: '3.17' };

/** Linh's robot, registered with its first registration, which it has not named yet. */
async function withHeld() {
  const sim = await withRobot();
  const first = sim.robot.lastRegistration!;
  /** It asks for a token, naming `registration`, or none, and says hello if it gets one. */
  const connect = (registration?: string, hello: DeviceHello = HOLDING) =>
    sim.cloud.connectDevice(sim.robot.key, hello, sim.session, registration);
  const confirm = (token = sim.linh.access) => sim.send('POST', `${sim.path}:confirm`, { token });
  /** A registration of the robot into `homeId`, with a new challenge there, for `token`. */
  async function register(token: string, homeId: string) {
    const issued = await sim.send('POST', `/app/v1/homes/${homeId}/device-challenges`, { token });
    const registration = sim.robot.register(issued.body.challenge as string, SETTINGS.server);
    const answer = await sim.send('POST', `/app/v1/homes/${homeId}/devices`, {
      token,
      json: { registration },
      headers: { 'idempotency-key': `"${sim.newKey()}"` },
    });
    return { answer, jti: sim.robot.lastRegistration! };
  }
  /** Someone outside the home sets the robot up in a home of their own: refused, `device_taken`,
   *  and the registration that the robot signed for it. */
  async function setUpElsewhere() {
    const bao = await sim.signIn('Bao');
    const theirs = (await sim.createHome(bao.access)).body.id as string;
    const { answer, jti } = await register(bao.access, theirs);
    expect([answer.status, answer.body.type]).toEqual([409, '/app/v1/problems/device_taken']);
    return jti;
  }
  return { ...sim, first, connect, confirm, register, setUpElsewhere };
}

test('a device that names the registration that bound it gets its session, and one that names another is held', async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  const before = await sim.read();
  expect([before.connected, 'held' in before]).toEqual([true, false]);
  sim.cloud.disconnectDevice(sim.robot.key);
  const elsewhere = await sim.setUpElsewhere();
  expect(sim.connect(elsewhere, { ...HOLDING, software: '0.12.0' })).toBe('authorization_pending');
  const held = await sim.read();
  // Held, not connected, its etag the same; the hello of a device held was never said.
  expect([held.held, held.connected, held.etag, held.software]).toEqual([
    true,
    false,
    before.etag,
    '0.11.0',
  ]);
  // So is the list.
  const list = await sim.send('GET', `/app/v1/homes/${sim.home}/devices`, {
    token: sim.minh.access,
  });
  expect((list.body.devices as Record<string, unknown>[])[0].held).toBe(true);
});

test('a device that has named its registration is held when it names none, and one that never has is not', async () => {
  const sim = await withHeld();
  // As a device of 3.16, which names none: taken, as long as it never named one.
  expect(sim.connect(undefined)).toBe('hello');
  expect(sim.connect(undefined)).toBe('hello');
  // A robot that updates itself, whose update requests the cloud relays while it is connected.
  expect(sim.connect(sim.first, { ...HOLDING, update: UPDATE })).toBe('hello');
  // Fallen back to software of 3.16, after it named one: held, even from the session it had,
  // which ends, so that nothing reaches it.
  expect(sim.connect(undefined)).toBe('authorization_pending');
  const held = await sim.read();
  expect([held.held, held.connected]).toEqual([true, false]);
  const asked = await sim.ask('installUpdate', { version: '0.8.0' });
  expect([asked.status, asked.body.type]).toEqual([409, '/app/v1/problems/device_not_connected']);
  expect(sim.session.asked).toEqual([]);
});

test('a binding with no registration recorded is never held', async () => {
  const sim = await withRobot();
  const issued = await sim.send('POST', `/app/v1/homes/${sim.home}/device-challenges`, {
    token: sim.linh.access,
  });
  // A robot of the tests whose registration names no jti, as one bound before 3.17 kept none.
  const robot = new Robot('4a4ce4bd-2853-43d8-98dc-000000000017');
  const registration = robot.register(issued.body.challenge as string, SETTINGS.server, {
    claims: { jti: undefined },
  });
  const registered = await sim.send('POST', `/app/v1/homes/${sim.home}/devices`, {
    token: sim.linh.access,
    json: { registration },
    headers: { 'idempotency-key': `"${sim.newKey()}"` },
  });
  expect(registered.status).toBe(201);
  for (const named of ['registration-9', undefined, 'registration-10']) {
    expect(sim.cloud.connectDevice(robot.key, HOLDING, {}, named)).toBe('hello');
  }
});

test('its home setting it up again lifts the hold, and the new registration binds it', async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  sim.cloud.disconnectDevice(sim.robot.key);
  const elsewhere = await sim.setUpElsewhere();
  expect(sim.connect(elsewhere)).toBe('authorization_pending');
  // A member of its home sets it up again: 200, the device that the cloud holds.
  const { answer, jti } = await sim.register(sim.minh.access, sim.home);
  expect([answer.status, 'held' in answer.body]).toEqual([200, false]);
  expect('held' in (await sim.read())).toBe(false);
  expect(sim.connect(jti)).toBe('hello');
  // The registration of before binds it no more.
  expect(sim.connect(sim.first)).toBe('authorization_pending');
});

test("a confirmation keeps what the device's latest held request named, and lets it in", async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  sim.cloud.disconnectDevice(sim.robot.key);
  const elsewhere = await sim.setUpElsewhere();
  expect(sim.connect('registration-guessed')).toBe('authorization_pending');
  expect(sim.connect(elsewhere)).toBe('authorization_pending');
  const before = await sim.read();
  // Minh, a member, confirms it: the device is no longer held, its etag the same.
  const confirmed = await sim.confirm(sim.minh.access);
  expect([confirmed.status, 'held' in confirmed.body, confirmed.body.etag]).toEqual([
    200,
    false,
    before.etag,
  ]);
  expect(sim.connect(elsewhere)).toBe('hello');
  expect((await sim.read()).connected).toBe(true);
  // What bound it before, and the request held before the latest, let nothing in.
  expect(sim.connect(sim.first)).toBe('authorization_pending');
  await sim.confirm();
  expect(sim.connect('registration-guessed')).toBe('authorization_pending');
});

test('a confirmation of a request that named none keeps the registration that bound it, and takes either', async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  expect(sim.connect(undefined)).toBe('authorization_pending');
  expect((await sim.confirm()).status).toBe(200);
  // Taken as a device that has never named one: none, or the one that bound it.
  expect(sim.connect(undefined)).toBe('hello');
  expect(sim.connect(sim.first)).toBe('hello');
  // Once it names it again, none is held again.
  expect(sim.connect(undefined)).toBe('authorization_pending');
});

test('a device that is not held is as it was: a confirmation is idempotent, and confirms nothing ahead', async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  const before = await sim.read();
  const confirmed = await sim.confirm();
  expect(confirmed.status).toBe(200);
  expect(confirmed.body).toEqual(before);
  expect((await sim.confirm()).body).toEqual(before);
  // A request that it sends afterwards, with another registration, is held all the same.
  sim.cloud.disconnectDevice(sim.robot.key);
  expect(sim.connect('registration-later')).toBe('authorization_pending');
});

test('a registration from another home changes nothing of a hold, and someone outside the home cannot confirm', async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  sim.cloud.disconnectDevice(sim.robot.key);
  const elsewhere = await sim.setUpElsewhere();
  expect(sim.connect(elsewhere)).toBe('authorization_pending');
  // A second home's registration, by the same person outside: refused, and held as before.
  const bao = await sim.signIn('Bao');
  const theirs = (await sim.createHome(bao.access)).body.id as string;
  const again = await sim.register(bao.access, theirs);
  expect(again.answer.status).toBe(409);
  expect((await sim.read()).held).toBe(true);
  // Their confirmation of a device of a home they are not in: 404, and nothing changes.
  const refused = await sim.confirm(bao.access);
  expect(refused.status).toBe(404);
  expect((await sim.read()).held).toBe(true);
  expect((await sim.send('POST', `${sim.path}:confirm`)).status).toBe(401);
});

test('removing a held device frees it: its next request is invalid_client', async () => {
  const sim = await withHeld();
  expect(sim.connect(sim.first)).toBe('hello');
  expect(sim.connect('registration-elsewhere')).toBe('authorization_pending');
  expect((await sim.send('DELETE', sim.path, { token: sim.minh.access })).status).toBe(204);
  expect(sim.connect('registration-elsewhere')).toBe('invalid_client');
});
