// SPDX-License-Identifier: MIT
// The simulated device's side of its updates keeps to the cloud link 3.9 (Update notices,
// Update requests and Update required) and the update channels (Choosing a release, Changing
// channel), with the simulated cloud: what it reports, how it installs, step by step, what it
// answers to each request, and what it does when the cloud requires an update.
import { nextVersion, SimulatedUpdater } from '@/src/shared/cloud';

import { type Body } from './simulated';
import { stable, withRobot } from './updating';

/** A clock of the tests' own: what the device schedules runs when the test says. */
class Clock {
  private now = 0;
  private tasks: { at: number; act: () => void }[] = [];

  readonly schedule = (seconds: number, act: () => void) => {
    const task = { at: this.now + seconds, act };
    this.tasks.push(task);
    return () => {
      this.tasks = this.tasks.filter((each) => each !== task);
    };
  };

  /** Runs what is due within `seconds`, in order. */
  pass(seconds: number): void {
    const until = this.now + seconds;
    for (;;) {
      const due = this.tasks.filter((task) => task.at <= until);
      if (due.length === 0) break;
      const first = due.reduce((earliest, task) => (task.at < earliest.at ? task : earliest));
      this.tasks = this.tasks.filter((task) => task !== first);
      this.now = first.at;
      first.act();
    }
    this.now = until;
  }

  get pending(): number {
    return this.tasks.length;
  }
}

const STEP = 2;

/** Linh's robot, which updates itself, on 0.6.3, with its clock. */
async function withUpdater(software = '0.6.3') {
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

test('removed, it stops, and its timers with it', async () => {
  const sim = await withUpdater();
  sim.cloud.publishChannel(stable({ version: '0.8.0' }));
  sim.updater.connect();
  sim.clock.pass(0);
  expect(sim.clock.pending).toBe(1);
  expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
  expect([sim.gone(), sim.clock.pending, sim.updater.connected]).toEqual([1, 0, false]);
  // Its next hello finds a cloud that no longer knows it.
  expect(sim.updater.connect()).toBe('invalid_client');
  expect(sim.gone()).toBe(2);
});

test('the studio publishes the next minor version, a pre-release on a channel but stable', () => {
  expect(nextVersion([], 'stable')).toBe('0.1.0');
  expect(nextVersion(['0.8.0', 'dev', '0.9.0-beta.2', '0.6.3'], 'stable')).toBe('0.10.0');
  expect(nextVersion(['0.8.0', '0.9.0-beta.2'], 'beta')).toBe('0.10.0-beta.1');
  expect(nextVersion(['1.2.3'], 'stable')).toBe('1.3.0');
});
