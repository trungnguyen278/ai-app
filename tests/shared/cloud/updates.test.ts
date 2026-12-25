// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the app API 1.11 and the cloud link 3.9 where the examples
// update-requests.json and updates.json do not go: what a device's `update` holds, the release
// notes, the problems of the update requests and their order, a device that answers too late,
// the lowest software that the cloud allows, and its notices of releases.
import type { UpdateAnswer } from '@/src/shared/cloud';

import { HELLO } from './robot';
import { SETTINGS, type Body } from './simulated';
import { ACTIONS, ID, NOTES, stable, UPDATE, UPDATING, withRobot } from './updating';

describe("a device's update, as the app reads it", () => {
  test('is absent until its first hello, and holds only `required` for a device that does not update itself', async () => {
    const sim = await withRobot();
    expect('update' in (await sim.read())).toBe(false);
    expect(sim.hello(HELLO)).toBe('hello');
    expect((await sim.read()).update).toEqual({ required: false });
  });

  test("names the requests that the device takes, from the cloud link 3.9, and the device's own fields", async () => {
    const sim = await withRobot();
    sim.hello();
    expect((await sim.read()).update).toEqual({ required: false, ...UPDATE, actions: ACTIONS });
    // A device of the cloud link 3.8 takes none, and gives no `channels`, which come from 3.9.
    sim.hello({ ...UPDATING, link: '3.8' });
    expect((await sim.read()).update).toEqual({
      required: false,
      channel: UPDATE.channel,
      automatic: UPDATE.automatic,
    });
    // Nor one whose link the cloud cannot read.
    sim.hello({ ...UPDATING, link: '3' });
    expect('actions' in ((await sim.read()).update as Body)).toBe(false);
    // From 3.9, of any minor or later major.
    sim.hello({ ...UPDATING, link: '3.10' });
    expect(((await sim.read()).update as Body).actions).toEqual(ACTIONS);
    sim.hello({ ...UPDATING, link: '4.0' });
    expect(((await sim.read()).update as Body).actions).toEqual(ACTIONS);
  });

  test("gives the fields that the device reports from the cloud link 3.8, and its channels and an install's waiting_for from 3.9, by the version of its session", async () => {
    const sim = await withRobot();
    const install = { version: '0.8.0', state: 'waiting', waiting_for: 'idle', progress: 0 };
    const update = { ...UPDATE, available: '0.8.0', install };
    // Before 3.8, which brings them, none.
    sim.hello({ ...UPDATING, link: '3.7', update });
    expect((await sim.read()).update).toEqual({ required: false });
    sim.hello({ ...UPDATING, link: '3.8', update });
    expect((await sim.read()).update).toEqual({
      required: false,
      channel: UPDATE.channel,
      automatic: UPDATE.automatic,
      available: '0.8.0',
      install: { version: '0.8.0', state: 'waiting', progress: 0 },
    });
    // An install's other fields come with it, a failure's error among them.
    const failed = { version: '0.8.0', state: 'failed', error: 'rolled_back' };
    sim.hello({ ...UPDATING, link: '3.8', update: { ...update, install: failed } });
    expect(((await sim.read()).update as Body).install).toEqual(failed);
    sim.hello({ ...UPDATING, link: '3.9', update });
    expect((await sim.read()).update).toEqual({
      required: false,
      ...update,
      actions: ACTIONS,
    });
  });

  test('drops the fields that the cloud does not know, of the update and of its install', async () => {
    const sim = await withRobot();
    const install = { version: '0.8.0', state: 'failed', error: 'rolled_back', cause: 'x' };
    // A device of a later cloud link may send fields that this one does not have.
    const update = { ...UPDATE, available: '0.8.0', install, future: 1 };
    sim.hello({ ...UPDATING, update });
    const { install: kept, ...rest } = (await sim.read()).update as Body;
    expect(kept).toEqual({ version: '0.8.0', state: 'failed', error: 'rolled_back' });
    expect('future' in rest).toBe(false);
    // And all the fields that it knows, in its session too.
    const waiting = { version: '0.8.0', state: 'waiting', waiting_for: 'idle', progress: 0 };
    sim.cloud.reportUpdate(sim.robot.key, { ...UPDATE, install: waiting });
    expect(((await sim.read()).update as Body).install).toEqual(waiting);
  });

  test('changes with what the device reports in its session, and not after it ends', async () => {
    const sim = await withRobot();
    sim.hello();
    sim.cloud.reportUpdate(sim.robot.key, { ...UPDATE, available: '0.8.0' });
    expect(((await sim.read()).update as Body).available).toBe('0.8.0');
    sim.cloud.disconnectDevice(sim.robot.key);
    sim.cloud.reportUpdate(sim.robot.key, UPDATE);
    expect(((await sim.read()).update as Body).available).toBe('0.8.0');
  });

  test("gives the release notes of `available`, from its channel's file, for its kind and model", async () => {
    const sim = await withRobot();
    sim.cloud.publishChannel({
      channel: 'stable',
      releases: [
        { kind: 'lamp', model: 'concept-v0', version: '0.8.0', notes: 'https://example.com/lamp' },
        { kind: 'robot', model: 'other', version: '0.8.0', notes: 'https://example.com/other' },
        { kind: 'robot', model: 'concept-v0', version: '0.8.0', notes: NOTES },
      ],
    });
    sim.hello({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    expect(((await sim.read()).update as Body).notes).toBe(NOTES);
    // None for a version that the file does not list, or that it lists without notes.
    sim.hello({ ...UPDATING, update: { ...UPDATE, available: '0.9.0' } });
    expect('notes' in ((await sim.read()).update as Body)).toBe(false);
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.hello({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    expect('notes' in ((await sim.read()).update as Body)).toBe(false);
    // Nor from another channel's file.
    sim.hello({ ...UPDATING, update: { ...UPDATE, channel: 'beta', available: '0.8.0' } });
    expect('notes' in ((await sim.read()).update as Body)).toBe(false);
  });

  test("does not change the device's etag", async () => {
    const sim = await withRobot();
    const before = (await sim.read()).etag;
    sim.hello();
    await sim.ask('installUpdate', { version: '0.8.0' });
    expect((await sim.read()).etag).toBe(before);
  });
});

describe('the update requests', () => {
  test('are relayed as the device takes them, and answered with the device as its answer leaves it', async () => {
    const sim = await withRobot();
    sim.hello();
    const waiting = { version: '0.8.0', state: 'waiting', waiting_for: 'charger' };
    sim.session.reply = async () => ({
      update: { ...UPDATE, available: '0.8.0', install: waiting },
    });
    const installed = await sim.ask('installUpdate', { version: '0.8.0' });
    expect(installed.status).toBe(200);
    expect(installed.headers.etag).toBeUndefined();
    expect(installed.body.update).toEqual({
      required: false,
      ...UPDATE,
      available: '0.8.0',
      install: waiting,
      actions: ACTIONS,
    });
    expect(await sim.read()).toEqual(installed.body);
    await sim.ask('cancelUpdate', { version: '0.8.0' });
    await sim.ask('configureUpdates', { automatic: false });
    await sim.ask('configureUpdates', { channel: 'beta' });
    await sim.ask('configureUpdates', { automatic: true, channel: 'stable' });
    expect(sim.session.asked).toEqual([
      { type: 'update.install', version: '0.8.0' },
      { type: 'update.cancel', version: '0.8.0' },
      { type: 'update.configure', automatic: false },
      { type: 'update.configure', channel: 'beta' },
      { type: 'update.configure', automatic: true, channel: 'stable' },
    ]);
  });

  test("pass on the device's refusals, and `not_supported` as device_unsupported", async () => {
    const sim = await withRobot();
    sim.hello();
    for (const code of ['update_unavailable', 'update_in_progress', 'unknown_channel']) {
      sim.session.reply = async () => ({ error: code });
      const refused = await sim.ask('configureUpdates', { channel: 'nightly' });
      expect([refused.status, refused.body.type]).toEqual([409, `/app/v1/problems/${code}`]);
    }
    sim.session.reply = async () => ({ error: 'not_supported' });
    const unsupported = await sim.ask('installUpdate', { version: '0.8.0' });
    expect(unsupported.body.type).toBe('/app/v1/problems/device_unsupported');
    expect(unsupported.body.title).toBe('Device unsupported');
    // A device that takes no request at all is asked nothing.
    sim.hello({ ...UPDATING, update: undefined });
    sim.session.asked.length = 0;
    const none = await sim.ask('installUpdate', { version: '0.8.0' });
    expect(none.body.type).toBe('/app/v1/problems/device_unsupported');
    expect(sim.session.asked).toEqual([]);
  });

  test('a simulated device that answers an error which the cloud link does not have is a bug of the tests', async () => {
    const sim = await withRobot();
    sim.hello();
    sim.session.reply = async () => ({ error: 'nope' });
    await expect(sim.ask('installUpdate', { version: '0.8.0' })).rejects.toThrow(
      'a simulated device answered an error that the cloud link does not have',
    );
  });

  test('a device whose session no answer reaches: device_not_connected, and one whose session has no side that answers: device_unsupported', async () => {
    const sim = await withRobot();
    sim.hello();
    sim.cloud.disconnectDevice(sim.robot.key);
    const closed = await sim.ask('installUpdate', { version: '0.8.0' });
    expect([closed.status, closed.body.type]).toEqual([
      409,
      '/app/v1/problems/device_not_connected',
    ]);
    expect(closed.body.title).toBe('Device not connected');
    sim.cloud.connectDevice(sim.robot.key, UPDATING);
    const silent = await sim.ask('installUpdate', { version: '0.8.0' });
    expect(silent.body.type).toBe('/app/v1/problems/device_unsupported');
  });

  test('wait for the device for device_answer_timeout, then answer 504, and a late answer still sets its update', async () => {
    const waits: { seconds: number; signal?: AbortSignal }[] = [];
    let timeOut = () => {};
    const sim = await withRobot(
      (seconds, signal) =>
        new Promise((resolve) => {
          waits.push({ seconds, signal });
          timeOut = () => resolve();
        }),
    );
    sim.hello();
    // A prompt answer ends the wait.
    const prompt = await sim.ask('configureUpdates', { automatic: false });
    expect(prompt.status).toBe(200);
    expect(waits.map(({ seconds, signal }) => [seconds, signal?.aborted])).toEqual([
      [SETTINGS.device_answer_timeout, true],
    ]);
    let answer = (_answer: UpdateAnswer) => {};
    sim.session.reply = () => new Promise((resolve) => (answer = resolve));
    const asked = sim.ask('configureUpdates', { channel: 'beta' });
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    timeOut();
    const late = await asked;
    expect(late.status).toBe(504);
    expect(late.body).toMatchObject({ type: 'about:blank', title: 'Gateway Timeout', status: 504 });
    answer({ update: { ...UPDATE, channel: 'beta' } });
    await new Promise((resolve) => setImmediate(resolve));
    expect(((await sim.read()).update as Body).channel).toBe('beta');
  });

  test('a connection that the device loses while the cloud waits ends no wait: 504 at its end, never device_not_connected', async () => {
    let timeOut = () => {};
    const sim = await withRobot(() => new Promise((resolve) => (timeOut = () => resolve())));
    sim.hello();
    sim.session.reply = () => new Promise(() => undefined);
    let settled = false;
    const asked = sim.ask('configureUpdates', { channel: 'beta' }).finally(() => (settled = true));
    await new Promise((resolve) => setImmediate(resolve));
    sim.cloud.disconnectDevice(sim.robot.key);
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    timeOut();
    expect((await asked).status).toBe(504);
  });

  test('a device removed from the home while the cloud waits for it: 404, as its read back is', async () => {
    const sim = await withRobot();
    sim.hello();
    let answer = (_answer: UpdateAnswer) => {};
    sim.session.reply = () => new Promise((resolve) => (answer = resolve));
    const asked = sim.ask('configureUpdates', { channel: 'beta' });
    await new Promise((resolve) => setImmediate(resolve));
    expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
    answer({ update: { ...UPDATE, channel: 'beta' } });
    const gone = await asked;
    expect(gone.status).toBe(404);
    expect(gone.body.type).toBe('about:blank');
  });

  test('check the person, the body and the device, in that order, before the device', async () => {
    const sim = await withRobot();
    sim.hello();
    const asked = (token?: string, json: unknown = { version: '0.8.0' }, path = sim.path) =>
      sim.send('POST', `${path}:installUpdate`, { token, json });
    expect((await asked(undefined, {})).status).toBe(401);
    // The body, before the home.
    const invalid = await asked(
      sim.minh.access,
      { version: 8 },
      `/app/v1/homes/${ID}/devices/${ID}`,
    );
    expect(invalid.status).toBe(400);
    const elsewhere = `/app/v1/homes/${sim.home}/devices/4a4ce4bd-2853-43d8-98dc-000000000000`;
    expect((await asked(sim.linh.access, undefined, elsewhere)).status).toBe(404);
    // A configuration that changes nothing is no request.
    const empty = await sim.send('POST', `${sim.path}:configureUpdates`, {
      token: sim.linh.access,
      json: {},
    });
    expect(empty.status).toBe(400);
    const cancel = await sim.send('POST', `${sim.path}:cancelUpdate`, {
      token: sim.linh.access,
      json: {},
    });
    expect(cancel.status).toBe(400);
    expect(sim.session.asked).toEqual([]);
  });
});

describe('the lowest software that the cloud allows', () => {
  test('refuses the hello below it, keeps what the device says, and ends the sessions that it would refuse', async () => {
    const sim = await withRobot();
    expect(sim.hello()).toBe('hello');
    // Another model's lowest leaves it be.
    sim.cloud.setLowest('robot', 'concept-v1', '1.0.0');
    sim.cloud.setLowest('lamp', 'concept-v0', '1.0.0');
    expect(sim.session.byes).toEqual([]);
    sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
    expect(sim.session.byes).toEqual(['update_required']);
    const refused = await sim.read();
    expect([refused.connected, (refused.update as Body).required]).toEqual([false, true]);
    // A required device takes no request: its session is closed.
    expect((await sim.ask('installUpdate', { version: '0.8.0' })).body.type).toBe(
      '/app/v1/problems/device_not_connected',
    );
    const installing = { version: '0.8.0', state: 'installing', progress: 40 };
    expect(sim.hello({ ...UPDATING, update: { ...UPDATE, install: installing } })).toBe(
      'update_required',
    );
    expect(((await sim.read()).update as Body).install).toEqual(installing);
    // At the lowest, it works again.
    expect(sim.hello({ ...UPDATING, software: '0.7.0' })).toBe('hello');
    expect(((await sim.read()).update as Body).required).toBe(false);
    // So too once the cloud allows any.
    sim.cloud.setLowest('robot', 'concept-v0', '0.8.0');
    expect(sim.session.byes).toEqual(['update_required', 'update_required']);
    sim.cloud.setLowest('robot', 'concept-v0', undefined);
    expect(sim.hello()).toBe('hello');
  });

  test('takes a software that SemVer cannot read as below it', async () => {
    const sim = await withRobot();
    expect(sim.hello({ ...UPDATING, software: 'dev' })).toBe('hello');
    sim.cloud.setLowest('robot', 'concept-v0', '0.0.1');
    expect(sim.hello({ ...UPDATING, software: 'dev' })).toBe('update_required');
  });

  test('ends no session that it did not open', async () => {
    const sim = await withRobot();
    sim.hello();
    sim.cloud.disconnectDevice(sim.robot.key);
    sim.cloud.setLowest('robot', 'concept-v0', '0.7.0');
    expect(sim.session.byes).toEqual([]);
  });
});

describe('the notices of releases', () => {
  test('tell a device in a session of 3.9 of a release above its available, once a session', async () => {
    const sim = await withRobot();
    sim.cloud.publishChannel(stable({ version: '0.8.0', from: '0.6.0' }, { version: '0.6.3' }));
    sim.hello();
    expect(sim.session.notices).toEqual([['stable', '0.8.0']]);
    // Reading the same file again tells it nothing new.
    sim.cloud.publishChannel(stable({ version: '0.8.0', from: '0.6.0' }));
    expect(sim.session.notices).toEqual([['stable', '0.8.0']]);
    // A newer release, it tells.
    sim.cloud.publishChannel(stable({ version: '0.9.0' }));
    expect(sim.session.notices).toEqual([
      ['stable', '0.8.0'],
      ['stable', '0.9.0'],
    ]);
    // A new session, it tells again.
    sim.hello();
    expect(sim.session.notices.at(-1)).toEqual(['stable', '0.9.0']);
    expect(sim.session.notices).toHaveLength(3);
  });

  test('tell nothing that the device knows, or of another channel, or to a device that does not take them', async () => {
    const sim = await withRobot();
    sim.cloud.publishChannel(stable({ version: '0.8.0' }));
    sim.hello({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    sim.hello({ ...UPDATING, update: { ...UPDATE, available: '0.9.0' } });
    sim.hello({ ...UPDATING, update: { ...UPDATE, channel: 'beta' } });
    sim.hello({ ...UPDATING, link: '3.8' });
    sim.hello({ ...UPDATING, update: undefined });
    sim.hello({ ...UPDATING, software: '0.8.0' });
    expect(sim.session.notices).toEqual([]);
    // Nor to a device whose session is closed.
    sim.cloud.disconnectDevice(sim.robot.key);
    sim.cloud.publishChannel(stable({ version: '0.9.0' }));
    expect(sim.session.notices).toEqual([]);
  });

  test('keep the channel file that the cloud read, for the tests', async () => {
    const sim = await withRobot();
    const file = stable({ version: '0.8.0', notes: NOTES });
    sim.cloud.publishChannel(file);
    file.releases.length = 0;
    expect(sim.cloud.channelFile('stable')?.releases).toHaveLength(1);
    expect(sim.cloud.channelFile('beta')).toBeUndefined();
  });
});

test('removing a device ends its session with bye', async () => {
  const sim = await withRobot();
  sim.hello();
  expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
  expect(sim.session.byes).toEqual(['revoked']);
});
