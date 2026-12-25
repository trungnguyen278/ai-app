// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the app API 1.22 for the requests that it relays to a device (How
// often a device is asked) where relay-rates.json does not go: which requests count, for each
// account and for each device, the order of the problems, a request that either rate refuses,
// turning Drop In off, and a Drop In's start with its Idempotency-Key.
import type { DeviceHello, Rate, SimulatedSettings } from '@/src/shared/cloud';

import { Robot } from './robot';
import { SETTINGS } from './simulated';
import { Session, UPDATING, withRobot } from './updating';

/** A robot of the cloud link 3.16 that updates itself, takes Drop Ins, its setting on, and opens
 *  set-up on request. */
const RELAYED: DeviceHello = {
  ...UPDATING,
  link: '3.16',
  drop_in: { on: true },
  allowed_classes: ['informational', 'privacy'],
  setup: { open: false },
};

const ACCOUNT: Rate = { limit: 3, period: 60 };
const DEVICE: Rate = { limit: 5, period: 300 };

/** Linh's robot, which takes every request relayed, has said hello, with rates of `settings`. */
async function withRates(settings: Partial<SimulatedSettings> = {}) {
  const sim = await withRobot(undefined, {
    relay_rate: ACCOUNT,
    device_relay_rate: DEVICE,
    ...settings,
  });
  sim.cloud.allowDropIn(true);
  expect(sim.hello(RELAYED)).toBe('hello');
  let keys = 0;
  /** Each request that the cloud relays to the device, as `token`. */
  const relayed = {
    install: (token: string) => sim.ask('installUpdate', { version: '0.8.0' }, token),
    cancel: (token: string) => sim.ask('cancelUpdate', { version: '0.8.0' }, token),
    configure: (token: string) => sim.ask('configureUpdates', { automatic: false }, token),
    openSetup: (token: string) => sim.send('POST', `${sim.path}:openSetup`, { token }),
    dropInOn: (token: string) => sim.ask('configureDropIn', { on: true }, token),
    start: (token: string, key = `01a2a000-0000-7000-8000-${String(++keys).padStart(12, '0')}`) =>
      sim.send('POST', `/app/v1/homes/${sim.home}/drop-ins`, {
        token,
        json: { device_id: sim.robot.id },
        headers: { 'idempotency-key': `"${key}"` },
      }),
  };
  /** Every way the device hears a request, counted. */
  const heard = () =>
    sim.session.asked.length +
    sim.session.setupOpens +
    sim.session.dropIns.filter((on) => on).length +
    sim.session.starts.length;
  return { ...sim, relayed, heard };
}

/** A refusal past a rate: 429, Problem Details of `about:blank`, and its Retry-After. */
function tooMany(answer: { status: number; headers: Record<string, string>; body: unknown }) {
  return [answer.status, (answer.body as { type?: string }).type, answer.headers['retry-after']];
}

test.each([
  ['installUpdate', 'install'],
  ['cancelUpdate', 'cancel'],
  ['configureUpdates', 'configure'],
  [':openSetup', 'openSetup'],
  [':configureDropIn on', 'dropInOn'],
  ['starting a Drop In', 'start'],
] as const)(
  '%s counts against the account, and past it gets 429 and asks nothing',
  async (_, kind) => {
    const sim = await withRates();
    for (let n = 0; n < ACCOUNT.limit; n += 1) {
      const answer = await sim.relayed[kind](sim.linh.access);
      expect(answer.status).toBeLessThan(300);
      // A Drop In ends at once, so that the next is not refused as the device busy.
      if (kind === 'start') {
        await sim.send('POST', `/app/v1/homes/${sim.home}/drop-ins/${answer.body.id}:end`, {
          token: sim.linh.access,
        });
      }
    }
    const heard = sim.heard();
    const refused = await sim.relayed[kind](sim.linh.access);
    // One every `period` / `limit` seconds, after the first `limit` at once.
    expect(tooMany(refused)).toEqual([429, 'about:blank', String(ACCOUNT.period / ACCOUNT.limit)]);
    expect(sim.heard()).toBe(heard);
    // Once its time has passed, the request is taken, and relayed.
    sim.later(ACCOUNT.period / ACCOUNT.limit);
    expect((await sim.relayed[kind](sim.linh.access)).status).toBeLessThan(300);
    expect(sim.heard()).toBe(heard + 1);
  },
);

test('Retry-After is the whole seconds, rounded up, until both rates would take the request', async () => {
  const sim = await withRates({ relay_rate: { limit: 2, period: 5 } });
  await sim.relayed.openSetup(sim.linh.access);
  await sim.relayed.openSetup(sim.linh.access);
  // 2.5 s between two at the steady rate: 2.5 s to wait, said as 3.
  expect(tooMany(await sim.relayed.openSetup(sim.linh.access))[2]).toBe('3');
  sim.later(2);
  expect(tooMany(await sim.relayed.openSetup(sim.linh.access))[2]).toBe('1');
});

test('after a long while without requests, a rate takes its limit at once again, and no more', async () => {
  const sim = await withRates();
  for (let n = 0; n < ACCOUNT.limit; n += 1) await sim.relayed.openSetup(sim.linh.access);
  // Within the session's access token's lifetime.
  sim.later(ACCOUNT.period * 5);
  for (let n = 0; n < ACCOUNT.limit; n += 1) {
    expect((await sim.relayed.openSetup(sim.linh.access)).status).toBe(200);
  }
  expect(tooMany(await sim.relayed.openSetup(sim.linh.access))[0]).toBe(429);
});

test("the device's rate counts every account's requests, and leaves each account's own", async () => {
  const sim = await withRates({ relay_rate: { limit: 100, period: 60 } });
  for (let n = 0; n < DEVICE.limit; n += 1) {
    const token = n % 2 === 0 ? sim.linh.access : sim.minh.access;
    expect((await sim.relayed.openSetup(token)).status).toBe(200);
  }
  const refused = await sim.relayed.openSetup(sim.linh.access);
  expect(tooMany(refused)).toEqual([429, 'about:blank', String(DEVICE.period / DEVICE.limit)]);
  expect((await sim.relayed.install(sim.minh.access)).status).toBe(429);
  // Another device of the home still takes Linh's requests.
  const other = new Robot('4a4ce4bd-2853-43d8-98dc-000000000002');
  const issued = await sim.send('POST', `/app/v1/homes/${sim.home}/device-challenges`, {
    token: sim.linh.access,
  });
  const registered = await sim.send('POST', `/app/v1/homes/${sim.home}/devices`, {
    token: sim.linh.access,
    json: { registration: other.register(issued.body.challenge as string, SETTINGS.server) },
    headers: { 'idempotency-key': `"${sim.newKey()}"` },
  });
  expect(registered.status).toBe(201);
  const session = new Session();
  expect(sim.cloud.connectDevice(other.key, RELAYED, session)).toBe('hello');
  const path = `/app/v1/homes/${sim.home}/devices/${other.id}`;
  expect((await sim.send('POST', `${path}:openSetup`, { token: sim.linh.access })).status).toBe(
    200,
  );
});

test("a request that the account's rate refuses takes nothing of the device's, and the reverse", async () => {
  const sim = await withRates({
    relay_rate: { limit: 1, period: 60 },
    device_relay_rate: { limit: 2, period: 600 },
  });
  expect((await sim.relayed.openSetup(sim.linh.access)).status).toBe(200);
  // Linh is past her own rate, again and again: the device's is left to the others.
  for (let n = 0; n < 5; n += 1) {
    expect((await sim.relayed.openSetup(sim.linh.access)).status).toBe(429);
  }
  expect((await sim.relayed.openSetup(sim.minh.access)).status).toBe(200);
  // Now the device's rate is spent: Bao, a third person of the home, is refused, and keeps his
  // own rate for another device.
  const bao = await sim.signIn('Bao');
  const invitation = await sim.send('POST', `/app/v1/homes/${sim.home}/invitations`, {
    token: sim.linh.access,
  });
  await sim.send('POST', '/app/v1/invitations:accept', {
    token: bao.access,
    json: { code: invitation.body.code },
  });
  expect(tooMany(await sim.relayed.openSetup(bao.access))[0]).toBe(429);
  sim.later(300);
  expect((await sim.relayed.openSetup(bao.access)).status).toBe(200);
});

test('the problems that the cloud answers without asking the device come before the rates, and count for none', async () => {
  const sim = await withRates({ relay_rate: { limit: 1, period: 60 } });
  expect((await sim.relayed.openSetup(sim.linh.access)).status).toBe(200);
  // Past her rate, Linh still gets each problem that holds first.
  sim.cloud.disconnectDevice(sim.robot.key);
  for (const kind of ['install', 'openSetup', 'dropInOn', 'start'] as const) {
    const answer = await sim.relayed[kind](sim.linh.access);
    expect([kind, answer.status, answer.body.type]).toEqual([
      kind,
      409,
      '/app/v1/problems/device_not_connected',
    ]);
  }
  expect(sim.hello({ ...RELAYED, update: undefined, setup: undefined })).toBe('hello');
  for (const kind of ['install', 'openSetup'] as const) {
    const answer = await sim.relayed[kind](sim.linh.access);
    expect([kind, answer.body.type]).toEqual([kind, '/app/v1/problems/device_unsupported']);
  }
  sim.cloud.allowDropIn(false);
  expect((await sim.relayed.dropInOn(sim.linh.access)).body.type).toBe(
    '/app/v1/problems/drop_in_unavailable',
  );
  expect((await sim.relayed.start(sim.linh.access)).body.type).toBe(
    '/app/v1/problems/drop_in_unavailable',
  );
  // Minh's requests are counted from the start: the refusals counted for no one.
  expect((await sim.relayed.dropInOn(sim.minh.access)).status).toBe(409);
});

test("a Drop In's own problems come before the rates: not allowed, and the device busy", async () => {
  const sim = await withRates({ relay_rate: { limit: 1, period: 60 } });
  const first = await sim.relayed.start(sim.linh.access);
  expect(first.status).toBe(201);
  expect((await sim.relayed.start(sim.minh.access)).body.type).toBe('/app/v1/problems/device_busy');
  expect((await sim.relayed.start(sim.linh.access)).body.type).toBe('/app/v1/problems/device_busy');
  expect(sim.hello({ ...RELAYED, drop_in: { on: false } })).toBe('hello');
  expect((await sim.relayed.start(sim.linh.access)).body.type).toBe(
    '/app/v1/problems/drop_in_not_allowed',
  );
});

test('turning Drop In off is never refused for a rate, and does not count', async () => {
  const sim = await withRates({ relay_rate: { limit: 1, period: 60 } });
  expect((await sim.relayed.dropInOn(sim.linh.access)).status).toBe(200);
  expect((await sim.relayed.dropInOn(sim.linh.access)).status).toBe(429);
  for (let n = 0; n < 5; n += 1) {
    expect((await sim.ask('configureDropIn', { on: false })).status).toBe(200);
  }
  expect(sim.session.dropIns).toEqual([true, false, false, false, false, false]);
  // Nor does ending a Drop In, which does not wait for the device: past the rate, it ends.
  sim.later(60);
  expect((await sim.relayed.dropInOn(sim.linh.access)).status).toBe(200);
  sim.later(60);
  const started = await sim.relayed.start(sim.linh.access);
  expect(started.status).toBe(201);
  expect((await sim.relayed.openSetup(sim.linh.access)).status).toBe(429);
  const path = `/app/v1/homes/${sim.home}/drop-ins/${started.body.id}:end`;
  expect((await sim.send('POST', path, { token: sim.linh.access })).status).toBe(200);
  expect((await sim.send('POST', path, { token: sim.linh.access })).status).toBe(200);
});

test("a Drop In's retry with its key gets the kept answer and counts for nothing; a 429 is kept for no key", async () => {
  const sim = await withRates({ relay_rate: { limit: 1, period: 60 } });
  const key = '01a2a000-0000-7000-8000-00000000000a';
  const first = await sim.relayed.start(sim.linh.access, key);
  expect(first.status).toBe(201);
  const retry = await sim.relayed.start(sim.linh.access, key);
  expect([retry.status, retry.body.id]).toEqual([201, first.body.id]);
  await sim.send('POST', `/app/v1/homes/${sim.home}/drop-ins/${first.body.id}:end`, {
    token: sim.linh.access,
  });
  // A new start is past the rate, and its 429 is not kept for its key: once Retry-After has
  // passed, the same key makes a new request, which the device takes.
  const other = '01a2a000-0000-7000-8000-00000000000b';
  expect((await sim.relayed.start(sim.linh.access, other)).status).toBe(429);
  sim.later(60);
  const later = await sim.relayed.start(sim.linh.access, other);
  expect(later.status).toBe(201);
  expect(later.body.id).not.toBe(first.body.id);
  expect(sim.session.starts).toHaveLength(2);
});
