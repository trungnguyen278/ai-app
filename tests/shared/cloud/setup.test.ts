// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the app API 1.19 and the cloud link 3.16 for opening set-up on a
// registered device (Opening set-up), as ai-cloud does (ai-cloud#81): what the app reads of a
// device's set-up, who asks, the problems and their order, a device that answers too late or with
// an error, and what the device reports of its own.
import type { DeviceHello, SetupAnswer } from '@/src/shared/cloud';

import { SETTINGS } from './simulated';
import { UPDATING, withRobot } from './updating';

/** The hello of a robot that opens set-up on request, set-up closed. */
const OPENING: DeviceHello = { ...UPDATING, link: '3.16', setup: { open: false } };

/** Linh's robot, which opens set-up on request, has said hello. */
async function withOpening(sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>) {
  const sim = await withRobot(sleep);
  expect(sim.hello(OPENING)).toBe('hello');
  return {
    ...sim,
    open: (token = sim.linh.access) => sim.send('POST', `${sim.path}:openSetup`, { token }),
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("a device's setup, as the app reads it", () => {
  test('is whether set-up is open, from a hello of 3.16 or later that carries it', async () => {
    const sim = await withRobot();
    expect('setup' in (await sim.read())).toBe(false);
    sim.hello(OPENING);
    expect((await sim.read()).setup).toEqual({ open: false });
    sim.hello({ ...OPENING, setup: { open: true } });
    expect((await sim.read()).setup).toEqual({ open: true });
    // None from a device of 3.15, one whose link the cloud cannot read, or one that sends none:
    // a hello without it clears it.
    for (const hello of [
      { ...OPENING, link: '3.15' },
      { ...OPENING, link: '3' },
      { ...OPENING, setup: undefined },
    ]) {
      sim.hello(hello);
      expect('setup' in (await sim.read())).toBe(false);
    }
    // From 3.16, of any later minor or major.
    for (const link of ['3.17', '4.0']) {
      sim.hello({ ...OPENING, link });
      expect((await sim.read()).setup).toEqual({ open: false });
    }
  });

  test('stays once the device is disconnected, as the cloud keeps it, and the etag does not change with it', async () => {
    const sim = await withOpening();
    const before = await sim.read();
    sim.cloud.reportSetup(sim.robot.key, { open: true });
    const open = await sim.read();
    expect(open.setup).toEqual({ open: true });
    expect(open.etag).toBe(before.etag);
    sim.cloud.disconnectDevice(sim.robot.key);
    const away = await sim.read();
    expect([away.connected, away.setup]).toEqual([false, { open: true }]);
  });

  test('changes with what the device reports in its session, and not after it ends', async () => {
    const sim = await withOpening();
    sim.cloud.reportSetup(sim.robot.key, { open: true });
    expect((await sim.read()).setup).toEqual({ open: true });
    sim.cloud.reportSetup(sim.robot.key, { open: false });
    expect((await sim.read()).setup).toEqual({ open: false });
    sim.cloud.disconnectDevice(sim.robot.key);
    sim.cloud.reportSetup(sim.robot.key, { open: true });
    expect((await sim.read()).setup).toEqual({ open: false });
  });
});

describe(':openSetup', () => {
  test('relays setup.open, and answers with the device as its answer leaves it, the etag unchanged', async () => {
    const sim = await withOpening();
    const before = await sim.read();
    const opened = await sim.open();
    expect(opened.status).toBe(200);
    expect(opened.body.setup).toEqual({ open: true });
    expect(opened.body.etag).toBe(before.etag);
    expect(await sim.read()).toEqual(opened.body);
    // The same again finds what the first did.
    expect((await sim.open()).body.setup).toEqual({ open: true });
    expect(sim.session.setupOpens).toBe(2);
  });

  test('opens it for a member, and for no one outside the home', async () => {
    const sim = await withOpening();
    expect((await sim.open(sim.minh.access)).status).toBe(200);
    const stranger = await sim.signIn('Bao');
    expect((await sim.open(stranger.access)).status).toBe(404);
    expect(sim.session.setupOpens).toBe(1);
  });

  test('answers the first problem that holds: device_unsupported, then device_not_connected', async () => {
    const sim = await withOpening();
    sim.cloud.disconnectDevice(sim.robot.key);
    const offline = await sim.open();
    expect([offline.status, offline.body.type]).toEqual([
      409,
      '/app/v1/problems/device_not_connected',
    ]);
    // A device that does not open set-up on request is refused so, connected or not.
    sim.hello({ ...OPENING, link: '3.15' });
    sim.cloud.disconnectDevice(sim.robot.key);
    const old = await sim.open();
    expect([old.status, old.body.type]).toEqual([409, '/app/v1/problems/device_unsupported']);
    expect(old.body.title).toBe('Device unsupported');
    sim.hello({ ...OPENING, setup: undefined });
    expect((await sim.open()).body.type).toBe('/app/v1/problems/device_unsupported');
    expect(sim.session.setupOpens).toBe(0);
  });

  test('takes `not_supported`, and a session with no side that answers, as device_unsupported, and another error as 502', async () => {
    const sim = await withOpening();
    sim.session.setupReply = async () => ({ error: 'not_supported' });
    const unsupported = await sim.open();
    expect([unsupported.status, unsupported.body.type]).toEqual([
      409,
      '/app/v1/problems/device_unsupported',
    ]);
    sim.session.setupReply = async (): Promise<SetupAnswer> => ({ error: 'internal_error' });
    const failed = await sim.open();
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({ type: 'about:blank', title: 'Bad Gateway', status: 502 });
    // Neither opened set-up.
    expect((await sim.read()).setup).toEqual({ open: false });
    sim.cloud.connectDevice(sim.robot.key, OPENING, {});
    expect((await sim.open()).body.type).toBe('/app/v1/problems/device_unsupported');
  });

  test('waits for the device for device_answer_timeout, then answers 504, and a late answer still sets its setup', async () => {
    const waits: number[] = [];
    let timeOut = () => {};
    const sim = await withOpening(
      (seconds) =>
        new Promise((resolve) => {
          waits.push(seconds);
          timeOut = () => resolve();
        }),
    );
    let answer = (_answer: SetupAnswer) => {};
    sim.session.setupReply = () => new Promise((resolve) => (answer = resolve));
    const asked = sim.open();
    await flush();
    expect(waits).toEqual([SETTINGS.device_answer_timeout]);
    timeOut();
    const late = await asked;
    expect(late.status).toBe(504);
    expect(late.body).toMatchObject({ type: 'about:blank', title: 'Gateway Timeout', status: 504 });
    answer({ setup: { open: true } });
    await flush();
    expect((await sim.read()).setup).toEqual({ open: true });
  });

  test('a device removed from the home while the cloud waits for it: 404, as its read back is', async () => {
    const sim = await withOpening();
    let answer = (_answer: SetupAnswer) => {};
    sim.session.setupReply = () => new Promise((resolve) => (answer = resolve));
    const asked = sim.open();
    await flush();
    expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
    answer({ setup: { open: true } });
    expect((await asked).status).toBe(404);
  });
});
