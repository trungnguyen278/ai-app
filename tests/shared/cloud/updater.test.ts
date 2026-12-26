// SPDX-License-Identifier: MIT
// The simulated device's side of its updates keeps to the cloud link 3.9 (Update notices,
// Update requests and Update required) and the update channels (Choosing a release, Changing
// channel), with the simulated cloud: what it reports, how it installs, step by step, what it
// answers to each request, and what it does when the cloud requires an update; and the Drop Ins
// that it takes and ends (the cloud link 3.15, Drop In); and its set-up, which it reports, and
// which the cloud asks it to open (the cloud link 3.16, Opening set-up); and its home holding it
// (the cloud link 3.17, Held for its home), and what it forgets once no longer bound (ai-robot
// modules/updates.py, _forget).
import { nextVersion, SimulatedUpdater, type SetupAnswer } from '@/src/shared/cloud';

import { Clock } from '../clock';
import { SETTINGS, type Body } from './simulated';
import { ID, stable, withRobot } from './updating';

const STEP = 2;

/** Linh's robot, which updates itself, on 0.6.3, with its clock; with `setup`, if it opens
 *  set-up on request. */
async function withUpdater(
  software = '0.6.3',
  setup?: ConstructorParameters<typeof SimulatedUpdater>[0]['setup'],
) {
  const sim = await withRobot();
  const clock = new Clock();
  let gone = 0;
  const updater = new SimulatedUpdater({
    cloud: sim.cloud,
    key: sim.robot.key,
    device: { kind: 'robot', model: 'concept-v0', software },
    step: STEP,
    schedule: clock.schedule,
    onGone: () => (gone += 1),
    setup,
  });
  return {
    ...sim,
    clock,
    updater,
    gone: () => gone,
    /** The device's `update`, as the app reads it. */
    update: async () => (await sim.read()).update as Body,
  };
}

test('it reports its updates in its hello: the channels it can follow, and automatic updates on', async () => {
  const sim = await withUpdater();
  expect(sim.updater.connect()).toBe('hello');
  expect(sim.updater.connected).toBe(true);
  expect(await sim.update()).toEqual({
    required: false,
    channel: 'stable',
    channels: ['stable', 'beta'],
    automatic: true,
    actions: ['install', 'cancel', 'configure'],
  });
  // With nothing to install, it schedules nothing.
  expect(sim.clock.pending).toBe(0);
});

test('told of a release, it reads its file, and installs it by itself, step by step, then restarts into it', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0', from: '0.6.0' }, { version: '0.6.3' }));
  let changes = 0;
  const unsubscribe = sim.updater.subscribe(() => (changes += 1));
  sim.updater.connect();
  sim.clock.pass(0);
  const seen = [(await sim.update()).install];
  for (let step = 0; step < 5; step++) {
    sim.clock.pass(STEP);
    seen.push((await sim.update()).install);
  }
  expect(seen).toEqual([
    { version: '0.8.0', state: 'downloading', progress: 0 },
    { version: '0.8.0', state: 'downloading', progress: 50 },
    { version: '0.8.0', state: 'installing', progress: 0 },
    { version: '0.8.0', state: 'installing', progress: 50 },
    { version: '0.8.0', state: 'restarting' },
    // Restarted, it says hello on 0.8.0: no install is left, and nothing newer is offered.
    undefined,
  ]);
  const device = await sim.read();
  expect([device.software, device.connected, sim.updater.software]).toEqual([
    '0.8.0',
    true,
    '0.8.0',
  ]);
  expect('available' in (device.update as Body)).toBe(false);
  expect(sim.clock.pending).toBe(0);
  expect(changes).toBeGreaterThan(5);
  unsubscribe();
  const before = changes;
  sim.cloud.publishChannel(stable({ version: '0.9.0' }));
  sim.clock.pass(0);
  expect(changes).toBe(before);
});

test('with automatic updates off, it reports the release, and installs it when its owner asks, once idle and on its charger', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  await sim.ask('configureUpdates', { automatic: false });
  sim.clock.pass(0);
  expect(await sim.update()).toMatchObject({ automatic: false, available: '0.8.0' });
  expect('install' in (await sim.update())).toBe(false);
  sim.updater.setBusy(true);
  const asked = await sim.ask('installUpdate', { version: '0.8.0' });
  expect((asked.body.update as Body).install).toEqual({
    version: '0.8.0',
    state: 'waiting',
    waiting_for: 'idle',
  });
  // Asked again, it leaves the install as it is.
  const again = await sim.ask('installUpdate', { version: '0.8.0' });
  expect((again.body.update as Body).install).toEqual((asked.body.update as Body).install);
  sim.updater.setCharging(false);
  sim.updater.setBusy(false);
  expect((await sim.update()).install).toEqual({
    version: '0.8.0',
    state: 'waiting',
    waiting_for: 'charger',
  });
  sim.updater.setCharging(true);
  expect((await sim.update()).install).toEqual({
    version: '0.8.0',
    state: 'downloading',
    progress: 0,
  });
});

test('it refuses a version that its channel does not offer, and an install while another is under way', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  sim.clock.pass(0);
  const other = await sim.ask('installUpdate', { version: '0.7.0' });
  expect(other.body.type).toBe('/app/v1/problems/update_unavailable');
  // It installs 0.8.0 by itself; a newer release comes while it does.
  sim.cloud.publishChannel(stable({ version: '0.9.0' }, { version: '0.8.0' }));
  sim.clock.pass(0);
  expect(await sim.update()).toMatchObject({ available: '0.9.0', install: { version: '0.8.0' } });
  const busy = await sim.ask('installUpdate', { version: '0.9.0' });
  expect(busy.body.type).toBe('/app/v1/problems/update_in_progress');
  const late = await sim.ask('cancelUpdate', { version: '0.8.0' });
  expect(late.body.type).toBe('/app/v1/problems/update_in_progress');
  // Cancelling another version leaves the install as it is.
  const unknown = await sim.ask('cancelUpdate', { version: '0.9.0' });
  expect(unknown.status).toBe(200);
  expect((unknown.body.update as Body).install).toMatchObject({ version: '0.8.0' });
});

test('cancelled while it waits, it drops the install, and installs that version by itself no more', async () => {
  const sim = await withUpdater();
  sim.updater.setBusy(true);
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  sim.clock.pass(0);
  expect((await sim.update()).install).toMatchObject({ state: 'waiting', waiting_for: 'idle' });
  const cancelled = await sim.ask('cancelUpdate', { version: '0.8.0' });
  expect((cancelled.body.update as Body).install).toBeUndefined();
  expect((cancelled.body.update as Body).available).toBe('0.8.0');
  // Turning automatic updates on again, or a new session, does not bring it back.
  await sim.ask('configureUpdates', { automatic: true });
  sim.updater.connect();
  sim.clock.pass(0);
  expect('install' in (await sim.update())).toBe(false);
  // Its owner may still ask for it.
  const asked = await sim.ask('installUpdate', { version: '0.8.0' });
  expect((asked.body.update as Body).install).toMatchObject({ version: '0.8.0' });
  await sim.ask('cancelUpdate', { version: '0.8.0' });
  // A newer release, it installs by itself.
  sim.cloud.publishChannel(stable({ version: '0.9.0' }));
  sim.clock.pass(0);
  expect((await sim.update()).install).toMatchObject({ version: '0.9.0', state: 'waiting' });
});

test('turning automatic updates off drops an install that it chose and that waits, not one that its owner asked for', async () => {
  const sim = await withUpdater();
  sim.updater.setBusy(true);
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  sim.clock.pass(0);
  const off = await sim.ask('configureUpdates', { automatic: false });
  expect((off.body.update as Body).install).toBeUndefined();
  await sim.ask('installUpdate', { version: '0.8.0' });
  await sim.ask('configureUpdates', { automatic: true });
  const offAgain = await sim.ask('configureUpdates', { automatic: false });
  expect((offAgain.body.update as Body).install).toMatchObject({ version: '0.8.0' });
});

test('an install that it chose by itself and that its owner then asks for stays when automatic updates go off', async () => {
  const sim = await withUpdater();
  sim.updater.setBusy(true);
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  sim.clock.pass(0);
  await sim.ask('installUpdate', { version: '0.8.0' });
  const off = await sim.ask('configureUpdates', { automatic: false });
  expect((off.body.update as Body).install).toMatchObject({ version: '0.8.0' });
});

test('it follows only a channel that it can, answers a change at once, then reads the new file, and never goes down', async () => {
  const sim = await withUpdater('0.9.0-beta.2');
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  const unknown = await sim.ask('configureUpdates', { channel: 'nightly', automatic: false });
  expect(unknown.body.type).toBe('/app/v1/problems/unknown_channel');
  // Nothing changed, the switch neither.
  expect(await sim.update()).toMatchObject({ channel: 'stable', automatic: true });
  sim.updater.setBusy(true);
  await sim.ask('configureUpdates', { channel: 'beta' });
  sim.cloud.publishChannel({
    channel: 'beta',
    releases: [{ kind: 'robot', model: 'concept-v0', version: '0.9.0-beta.3' }],
  });
  sim.clock.pass(0);
  expect(await sim.update()).toMatchObject({
    channel: 'beta',
    available: '0.9.0-beta.3',
    install: { version: '0.9.0-beta.3', state: 'waiting' },
  });
  // Back on stable, 0.8.0 is below what it runs: it is offered nothing.
  const back = await sim.ask('configureUpdates', { channel: 'stable' });
  expect((back.body.update as Body).available).toBeUndefined();
  sim.clock.pass(0);
  expect(await sim.update()).toMatchObject({ channel: 'stable' });
  expect('available' in (await sim.update())).toBe(false);
  // Its install of beta's release, which waited, went with it.
  expect('install' in (await sim.update())).toBe(false);
});

test("an install that waits stays while the new channel's file offers its release", async () => {
  const sim = await withUpdater();
  sim.updater.setBusy(true);
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.cloud.publishChannel({
    channel: 'beta',
    releases: [
      { kind: 'robot', model: 'concept-v0', version: '0.9.0-beta.1' },
      { kind: 'robot', model: 'concept-v0', version: '0.8.0' },
    ],
  });
  sim.updater.connect();
  sim.clock.pass(0);
  // Its owner asks for the install that it chose, which stays when automatic updates go off.
  await sim.ask('installUpdate', { version: '0.8.0' });
  await sim.ask('configureUpdates', { channel: 'beta', automatic: false });
  sim.clock.pass(0);
  expect(await sim.update()).toMatchObject({
    available: '0.9.0-beta.1',
    install: { version: '0.8.0', state: 'waiting' },
  });
});

test('an install that fails says why, and its owner tries again', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.failNext = 'rolled_back';
  sim.updater.connect();
  sim.clock.pass(0);
  sim.clock.pass(STEP * 3);
  expect((await sim.update()).install).toEqual({
    version: '0.8.0',
    state: 'failed',
    error: 'rolled_back',
  });
  expect(sim.clock.pending).toBe(0);
  // A failure is not cancelled: it stays.
  await sim.ask('cancelUpdate', { version: '0.8.0' });
  expect((await sim.update()).install).toMatchObject({ state: 'failed' });
  const retried = await sim.ask('installUpdate', { version: '0.8.0' });
  expect((retried.body.update as Body).install).toEqual({
    version: '0.8.0',
    state: 'downloading',
    progress: 0,
  });
  expect(sim.updater.failNext).toBeUndefined();
});

test('required, it installs the update by itself, automatic updates off or not, reports it in its hellos, and works again once it runs it', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.setBusy(true);
  sim.updater.connect();
  await sim.ask('configureUpdates', { automatic: false });
  sim.clock.pass(0);
  sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
  expect([sim.updater.required, sim.updater.connected]).toEqual([true, false]);
  // Its next hello, refused, reports the install that it queued.
  sim.clock.pass(STEP);
  expect(await sim.update()).toMatchObject({
    required: true,
    automatic: false,
    install: { version: '0.8.0', state: 'waiting', waiting_for: 'idle' },
  });
  sim.updater.setBusy(false);
  sim.clock.pass(STEP);
  expect((await sim.update()).install).toEqual({
    version: '0.8.0',
    state: 'downloading',
    progress: 50,
  });
  sim.clock.pass(STEP * 4);
  const device = await sim.read();
  expect([device.software, device.connected, (device.update as Body).required]).toEqual([
    '0.8.0',
    true,
    false,
  ]);
  expect(sim.updater.required).toBe(false);
});

test('required, a failed install waits for its owner on the device, who tries again', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
  sim.updater.failNext = 'rolled_back';
  expect(sim.updater.connect()).toBe('update_required');
  sim.clock.pass(STEP * 3);
  expect((await sim.update()).install).toMatchObject({ state: 'failed', error: 'rolled_back' });
  // It keeps saying hello, refused, and installs nothing by itself.
  sim.clock.pass(STEP * 3);
  expect((await sim.update()).install).toMatchObject({ state: 'failed' });
  sim.updater.installOnDevice();
  expect((await sim.update()).install).toMatchObject({ state: 'downloading', progress: 0 });
  // Asked again while it runs, it does nothing.
  sim.updater.installOnDevice();
  sim.clock.pass(STEP * 5);
  expect((await sim.read()).software).toBe('0.8.0');
});

test('asked on the device, it installs the release that it offers', async () => {
  const sim = await withUpdater();
  sim.updater.installOnDevice();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  await sim.ask('configureUpdates', { automatic: false });
  sim.clock.pass(0);
  expect('install' in (await sim.update())).toBe(false);
  sim.updater.installOnDevice();
  expect((await sim.update()).install).toMatchObject({ version: '0.8.0', state: 'downloading' });
});

test('it ignores a notice of another channel, or of the version that it reports', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  await sim.ask('configureUpdates', { automatic: false });
  sim.clock.pass(0);
  expect(sim.updater.available).toBe('0.8.0');
  sim.updater.notice('beta', '0.9.0-beta.1');
  sim.updater.notice('stable', '0.8.0');
  expect(sim.clock.pending).toBe(0);
  sim.updater.notice('stable', '0.9.0');
  expect(sim.clock.pending).toBe(1);
});

test("removed, it says so, and its install goes on, as the robot's does", async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  sim.clock.pass(0);
  expect(sim.clock.pending).toBe(1);
  expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
  expect([sim.gone(), sim.clock.pending, sim.updater.connected]).toEqual([1, 1, false]);
  // It connects again, and finds a cloud that no longer knows it: its install goes on.
  expect(sim.updater.connect()).toBe('invalid_client');
  expect([sim.gone(), sim.clock.pending]).toEqual([2, 1]);
  // Restarted into the release, it says hello, and finds that cloud again.
  sim.clock.pass(STEP * 5);
  expect([sim.updater.software, sim.gone(), sim.clock.pending]).toEqual(['0.8.0', 3, 0]);
});

test('connected to another server, its hello goes there', async () => {
  const sim = await withUpdater();
  const other = await withRobot();
  expect(sim.updater.connect({ cloud: other.cloud, registration: undefined })).toBe(
    'invalid_client',
  );
  expect(sim.updater.connect({ cloud: sim.cloud, registration: undefined })).toBe('hello');
});

test('held by its home, it says so, and opens no session, and its install goes on (the cloud link 3.17, Held for its home)', async () => {
  const sim = await withRobot();
  const clock = new Clock();
  const told: string[] = [];
  const updater = new SimulatedUpdater({
    cloud: sim.cloud,
    key: sim.robot.key,
    registration: sim.robot.lastRegistration,
    device: { kind: 'robot', model: 'concept-v0', software: '0.6.3' },
    step: STEP,
    schedule: clock.schedule,
    onGone: () => told.push('gone'),
    onHeld: () => told.push('held'),
  });
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  // Its requests name the registration that binds it: it says hello, and installs the release.
  expect(updater.connect()).toBe('hello');
  clock.pass(0);
  expect([updater.connected, clock.pending]).toEqual([true, 1]);
  // Its home registers it again, from another set-up, which its next request does not name.
  const issued = await sim.send('POST', `/app/v1/homes/${sim.home}/device-challenges`, {
    token: sim.linh.access,
  });
  const again = await sim.send('POST', `/app/v1/homes/${sim.home}/devices`, {
    token: sim.linh.access,
    json: { registration: sim.robot.register(issued.body.challenge as string, SETTINGS.server) },
    headers: { 'idempotency-key': `"${sim.newKey()}"` },
  });
  expect(again.status).toBe(200);
  expect(updater.connect()).toBe('authorization_pending');
  expect([told, updater.connected, clock.pending]).toEqual([['held'], false, 1]);
  expect((await sim.read()).held).toBe(true);
  // Restarted into the release, it says hello, and its home holds it still.
  clock.pass(STEP * 5);
  expect([updater.software, told, clock.pending]).toEqual(['0.8.0', ['held', 'held'], 0]);
  // Its home's set-up gives it the registration that binds it now: its requests name that one.
  expect(updater.connect({ cloud: sim.cloud, registration: sim.robot.lastRegistration })).toBe(
    'hello',
  );
  expect(updater.connected).toBe(true);
});

describe("no longer bound, it forgets its owner's choices, as the robot's updates do (ai-robot modules/updates.py, _forget)", () => {
  test('an install that its owner chose and that waits goes, with their choices and its Drop In setting', async () => {
    const sim = await withUpdater();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.updater.connect();
    await sim.ask('configureUpdates', { automatic: false });
    sim.clock.pass(0);
    sim.updater.setBusy(true);
    await sim.ask('installUpdate', { version: '0.8.0' });
    sim.updater.dropIn = true;
    sim.updater.forget();
    expect([sim.updater.channel, sim.updater.automatic, sim.updater.dropIn]).toEqual([
      'stable',
      true,
      false,
    ]);
    // Its automatic updates on again, it chose the release by itself: turned off, they drop it.
    expect((await sim.update()).install).toEqual({
      version: '0.8.0',
      state: 'waiting',
      waiting_for: 'idle',
    });
    await sim.ask('configureUpdates', { automatic: false });
    expect((await sim.update()).install).toBeUndefined();
  });

  test('a release whose install its owner cancelled, it installs by itself again', async () => {
    const sim = await withUpdater();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.updater.setBusy(true);
    sim.updater.connect();
    sim.clock.pass(0);
    await sim.ask('cancelUpdate', { version: '0.8.0' });
    sim.updater.setBusy(false);
    expect((await sim.update()).install).toBeUndefined();
    sim.updater.forget();
    expect((await sim.update()).install).toEqual({
      version: '0.8.0',
      state: 'downloading',
      progress: 0,
    });
    sim.clock.pass(STEP * 5);
    expect(sim.updater.software).toBe('0.8.0');
  });

  test('following another channel, it follows its default again, and reads its file', async () => {
    const sim = await withUpdater();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.cloud.publishChannel({
      channel: 'beta',
      releases: [{ kind: 'robot', model: 'concept-v0', version: '0.9.0-beta.1' }],
    });
    sim.updater.connect();
    await sim.ask('configureUpdates', { channel: 'beta', automatic: false });
    sim.clock.pass(0);
    expect(sim.updater.available).toBe('0.9.0-beta.1');
    sim.updater.forget();
    expect([sim.updater.channel, sim.updater.available]).toEqual(['stable', undefined]);
    sim.clock.pass(0);
    expect(await sim.update()).toMatchObject({
      channel: 'stable',
      available: '0.8.0',
      install: { version: '0.8.0', state: 'downloading', progress: 0 },
    });
  });

  test('an install under way stays, even one that its owner chose', async () => {
    const sim = await withUpdater();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.updater.connect();
    await sim.ask('configureUpdates', { automatic: false });
    sim.clock.pass(0);
    sim.updater.installOnDevice();
    sim.clock.pass(STEP);
    sim.updater.forget();
    expect((await sim.update()).install).toEqual({
      version: '0.8.0',
      state: 'downloading',
      progress: 50,
    });
    sim.clock.pass(STEP * 4);
    expect(sim.updater.software).toBe('0.8.0');
  });

  test('the last install that failed stays', async () => {
    const sim = await withUpdater();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.updater.failNext = 'rolled_back';
    sim.updater.connect();
    sim.clock.pass(0);
    sim.clock.pass(STEP * 3);
    sim.updater.forget();
    expect((await sim.update()).install).toEqual({
      version: '0.8.0',
      state: 'failed',
      error: 'rolled_back',
    });
  });

  test('an install that the cloud required stays one that it requires', async () => {
    const sim = await withUpdater();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.updater.setBusy(true);
    sim.updater.connect();
    await sim.ask('configureUpdates', { automatic: false });
    sim.clock.pass(0);
    sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
    // The cloud allows its software again before it installs the release: its next hello opens a
    // session.
    sim.cloud.setLowest('robot', 'concept-v0', undefined);
    sim.clock.pass(STEP);
    expect(sim.updater.connected).toBe(true);
    sim.updater.forget();
    // Its automatic updates off, it still installs the release.
    await sim.ask('configureUpdates', { automatic: false });
    expect((await sim.update()).install).toEqual({
      version: '0.8.0',
      state: 'waiting',
      waiting_for: 'idle',
    });
  });
});

test('the studio publishes the next minor version, a pre-release on a channel but stable', () => {
  expect(nextVersion([], 'stable')).toBe('0.1.0');
  expect(nextVersion(['0.8.0', 'dev', '0.9.0-beta.2', '0.6.3'], 'stable')).toBe('0.10.0');
  expect(nextVersion(['0.8.0', '0.9.0-beta.2'], 'beta')).toBe('0.10.0-beta.1');
  expect(nextVersion(['1.2.3'], 'stable')).toBe('1.3.0');
});

describe('its Drop Ins (the cloud link 3.15, Drop In)', () => {
  const NOT_ALLOWED = '/app/v1/problems/drop_in_not_allowed';
  const BUSY = '/app/v1/problems/device_busy';

  /** Linh's robot, its Drop In setting on, and Linh dropping in on it, as the app asks. */
  async function withDropping() {
    const sim = await withUpdater();
    await sim.updater.configureDropIn(true);
    expect(sim.updater.connect()).toBe('hello');
    const base = `/app/v1/homes/${sim.home}/drop-ins`;
    return {
      ...sim,
      start: () =>
        sim.send('POST', base, {
          token: sim.linh.access,
          json: { device_id: ID },
          headers: { 'idempotency-key': `"${sim.newKey()}"` },
        }),
      /** Why the Drop In `id` ended, as Linh reads its record. */
      reasonOf: async (id: unknown) =>
        (await sim.send('GET', `${base}/${id}`, { token: sim.linh.access })).body.end_reason,
    };
  }

  type Dropping = Awaited<ReturnType<typeof withDropping>>;
  const problem = (answer: { status: number; body: Body }) => [answer.status, answer.body.type];

  /** Linh drops in, and the device shows her. */
  async function dropIn(sim: Dropping) {
    const started = await sim.start();
    expect(started.status).toBe(201);
    expect(sim.updater.dropInFrom).toEqual({ conversation: started.body.id, name: 'Linh' });
    return started.body.id;
  }

  test('it takes one and shows who listens, and ends it when someone at it touches it', async () => {
    const sim = await withDropping();
    const id = await dropIn(sim);
    // The studio's screen shows each change.
    let changes = 0;
    sim.updater.subscribe(() => (changes += 1));
    // One at a time.
    expect(problem(await sim.start())).toEqual([409, BUSY]);
    sim.updater.hangUp();
    expect(sim.updater.dropInFrom).toBeUndefined();
    expect(changes).toBe(1);
    expect(await sim.reasonOf(id)).toBe('user');
    // In another conversation, it is busy too.
    sim.updater.setBusy(true);
    expect(problem(await sim.start())).toEqual([409, BUSY]);
    expect(sim.updater.dropInFrom).toBeUndefined();
    sim.updater.setBusy(false);
    await dropIn(sim);
  });

  test('muting its microphone ends one, and it refuses one while muted', async () => {
    const sim = await withDropping();
    const id = await dropIn(sim);
    let changes = 0;
    sim.updater.subscribe(() => (changes += 1));
    sim.updater.setMuted(true);
    expect(sim.updater.dropInFrom).toBeUndefined();
    expect(sim.updater.muted).toBe(true);
    expect(changes).toBe(1);
    expect(await sim.reasonOf(id)).toBe('muted');
    expect(problem(await sim.start())).toEqual([409, NOT_ALLOWED]);
    sim.updater.setMuted(false);
    await dropIn(sim);
  });

  test('turning its setting or its privacy class off ends one, which it refuses then', async () => {
    // The cloud hears of the setting and of the class, and refuses the next itself; asked to turn
    // the setting off, the device does, and refuses it.
    for (const off of [
      (sim: Dropping) => sim.updater.turnOffDropIn(),
      (sim: Dropping) => sim.updater.setPrivacy(false),
      (sim: Dropping) => void sim.updater.configureDropIn(false),
    ]) {
      const sim = await withDropping();
      const id = await dropIn(sim);
      off(sim);
      expect(sim.updater.dropInFrom).toBeUndefined();
      expect(await sim.reasonOf(id)).toBe('not_allowed');
      expect(problem(await sim.start())).toEqual([409, NOT_ALLOWED]);
      expect(sim.updater.dropInFrom).toBeUndefined();
    }
    // Its privacy class allowed again, it takes one again.
    const sim = await withDropping();
    sim.updater.setPrivacy(false);
    sim.updater.setPrivacy(true);
    await dropIn(sim);
  });

  test("the cloud's end of one ends it on the device; another conversation's leaves it", async () => {
    const sim = await withDropping();
    const id = await dropIn(sim);
    sim.updater.endConversation('another');
    expect(sim.updater.dropInFrom).toEqual({ conversation: id, name: 'Linh' });
    const ended = await sim.send('POST', `/app/v1/homes/${sim.home}/drop-ins/${id}:end`, {
      token: sim.linh.access,
    });
    expect(ended.status).toBe(200);
    expect(sim.updater.dropInFrom).toBeUndefined();
    expect(await sim.reasonOf(id)).toBe('user');
  });

  test('removed, it hears the end of one before its session ends', async () => {
    const sim = await withDropping();
    const id = await dropIn(sim);
    const removed = await sim.send('DELETE', sim.path, { token: sim.linh.access });
    expect(removed.status).toBe(204);
    expect(sim.updater.dropInFrom).toBeUndefined();
    expect(sim.gone()).toBe(1);
    expect(await sim.reasonOf(id)).toBe('not_allowed');
  });
});

describe('its set-up (the cloud link 3.16, Opening set-up)', () => {
  test('one that opens set-up on request says in each hello whether it is open, and answers setup.open as its set-up does', async () => {
    let open = false;
    const answers: SetupAnswer[] = [{ setup: { open: true } }, { error: 'internal_error' }];
    const sim = await withUpdater('0.6.3', {
      get open() {
        return open;
      },
      openSetup: async () => answers.shift()!,
    });
    expect(sim.updater.connect()).toBe('hello');
    expect((await sim.read()).setup).toEqual({ open: false });
    // Its next hello, once it connects again.
    open = true;
    expect(sim.updater.connect()).toBe('hello');
    expect((await sim.read()).setup).toEqual({ open: true });
    const path = `${sim.path}:openSetup`;
    expect((await sim.send('POST', path, { token: sim.linh.access })).status).toBe(200);
    expect((await sim.send('POST', path, { token: sim.linh.access })).status).toBe(502);
    expect(answers).toEqual([]);
  });

  test('one that does not says nothing of it, and has no answer to setup.open', async () => {
    const sim = await withUpdater();
    expect(sim.updater.connect()).toBe('hello');
    expect('setup' in (await sim.read())).toBe(false);
    expect(sim.updater.openSetup).toBeUndefined();
  });
});
