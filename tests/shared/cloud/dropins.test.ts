// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the app API 1.17 and the cloud link 3.15 for a device's Drop In
// setting (Dropping in: Its setting): what the app reads of it, who changes it, the problems and
// their order, a device that answers too late or with an error, and the device's own settings.
import type { DeviceHello, DropInAnswer } from '@/src/shared/cloud';

import { SETTINGS, type Body } from './simulated';
import { UPDATING, withRobot } from './updating';

/** The hello of a robot that takes Drop Ins, its setting off, whose owner allows `privacy`. */
const DROPPING: DeviceHello = {
  ...UPDATING,
  link: '3.15',
  drop_in: { on: false },
  allowed_classes: ['informational', 'privacy'],
};

/** Linh's robot, which takes Drop Ins, has said hello. */
async function withDropIn(sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>) {
  const sim = await withRobot(sleep);
  expect(sim.hello(DROPPING)).toBe('hello');
  return {
    ...sim,
    configure: (on: boolean, token = sim.linh.access) => sim.ask('configureDropIn', { on }, token),
    /** Minh, a member until now, is made an admin. */
    promote: async () => {
      const members = await sim.send('GET', `/app/v1/homes/${sim.home}/members`, {
        token: sim.linh.access,
      });
      const minh = (members.body.members as Body[]).find((member) => member.role === 'member');
      const changed = await sim.send('PATCH', `/app/v1/homes/${sim.home}/members/${minh?.id}`, {
        token: sim.linh.access,
        json: { role: 'admin' },
      });
      expect(changed.status).toBe(200);
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("a device's drop_in, as the app reads it", () => {
  test('is its setting, and whether its owner allows privacy, from a hello of 3.15 or later that carries it', async () => {
    const sim = await withRobot();
    expect('drop_in' in (await sim.read())).toBe(false);
    sim.hello(DROPPING);
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: true });
    sim.hello({ ...DROPPING, drop_in: { on: true }, allowed_classes: ['informational'] });
    expect((await sim.read()).drop_in).toEqual({ on: true, allowed: false });
    // A hello without allowed classes allows none.
    sim.hello({ ...DROPPING, allowed_classes: undefined });
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: false });
    // None from a device of 3.14, one whose link the cloud cannot read, or one that sends none.
    for (const hello of [
      { ...DROPPING, link: '3.14' },
      { ...DROPPING, link: '3' },
      { ...DROPPING, drop_in: undefined },
    ]) {
      sim.hello(hello);
      expect('drop_in' in (await sim.read())).toBe(false);
    }
    // From 3.15, of any later minor or major.
    for (const link of ['3.16', '4.0']) {
      sim.hello({ ...DROPPING, link });
      expect((await sim.read()).drop_in).toEqual({ on: false, allowed: true });
    }
  });

  test("is absent while the service's switch is off, and back as the device left it once it is on", async () => {
    const sim = await withDropIn();
    sim.cloud.allowDropIn(false);
    expect('drop_in' in (await sim.read())).toBe(false);
    sim.cloud.allowDropIn(true);
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: true });
  });

  test('changes with what the device reports in its session, and not after it ends', async () => {
    const sim = await withDropIn();
    expect((await sim.configure(true)).status).toBe(200);
    // Its own settings turn it off, and its owner stops allowing privacy.
    sim.cloud.reportDropIn(sim.robot.key, { on: false });
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: true });
    sim.cloud.reportAllowedClasses(sim.robot.key, ['informational']);
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: false });
    sim.cloud.disconnectDevice(sim.robot.key);
    sim.cloud.reportDropIn(sim.robot.key, { on: true });
    sim.cloud.reportAllowedClasses(sim.robot.key, ['informational', 'privacy']);
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: false });
    // A device that takes none gains no setting from a report.
    sim.hello(UPDATING);
    sim.cloud.reportDropIn(sim.robot.key, { on: true });
    expect('drop_in' in (await sim.read())).toBe(false);
  });
});

describe(':configureDropIn', () => {
  test('relays the setting, and answers with the device as its answer leaves it, the etag unchanged', async () => {
    const sim = await withDropIn();
    const before = await sim.read();
    const on = await sim.configure(true);
    expect(on.status).toBe(200);
    expect(on.body.drop_in).toEqual({ on: true, allowed: true });
    expect(on.body.etag).toBe(before.etag);
    expect(await sim.read()).toEqual(on.body);
    expect((await sim.configure(false)).body.drop_in).toEqual({ on: false, allowed: true });
    // The same again finds what the first did.
    expect((await sim.configure(false)).body.drop_in).toEqual({ on: false, allowed: true });
    expect(sim.session.dropIns).toEqual([true, false, false]);
  });

  test('turns it on for the owner alone, and off for the owner or an admin', async () => {
    const sim = await withDropIn();
    const refused = async (on: boolean) => {
      const answer = await sim.configure(on, sim.minh.access);
      expect([answer.status, answer.body.type]).toEqual([403, '/app/v1/problems/role_required']);
    };
    await refused(true);
    await refused(false);
    await sim.promote();
    await refused(true);
    expect((await sim.configure(false, sim.minh.access)).status).toBe(200);
    // Each refusal asked the device nothing.
    expect(sim.session.dropIns).toEqual([false]);
  });

  test('answers the first problem that holds: the roles, drop_in_unavailable, then device_not_connected', async () => {
    const sim = await withDropIn();
    sim.cloud.disconnectDevice(sim.robot.key);
    sim.cloud.allowDropIn(false);
    const member = await sim.configure(true, sim.minh.access);
    expect(member.body.type).toBe('/app/v1/problems/role_required');
    const off = await sim.configure(true);
    expect([off.status, off.body.type]).toEqual([409, '/app/v1/problems/drop_in_unavailable']);
    expect(off.body.title).toBe('Drop in unavailable');
    sim.cloud.allowDropIn(true);
    const offline = await sim.configure(true);
    expect([offline.status, offline.body.type]).toEqual([
      409,
      '/app/v1/problems/device_not_connected',
    ]);
    // A device that takes none is asked nothing.
    sim.hello({ ...DROPPING, link: '3.14' });
    const none = await sim.configure(true);
    expect(none.body.type).toBe('/app/v1/problems/drop_in_unavailable');
    expect(sim.session.dropIns).toEqual([]);
  });

  test('takes `not_supported`, and a session with no side that answers, as drop_in_unavailable, and another error as 502', async () => {
    const sim = await withDropIn();
    sim.session.dropInReply = async () => ({ error: 'not_supported' });
    const unsupported = await sim.configure(true);
    expect([unsupported.status, unsupported.body.type]).toEqual([
      409,
      '/app/v1/problems/drop_in_unavailable',
    ]);
    sim.session.dropInReply = async (): Promise<DropInAnswer> => ({ error: 'internal_error' });
    const failed = await sim.configure(true);
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({ type: 'about:blank', title: 'Bad Gateway', status: 502 });
    // Neither changed the setting.
    expect((await sim.read()).drop_in).toEqual({ on: false, allowed: true });
    sim.cloud.connectDevice(sim.robot.key, DROPPING, {});
    expect((await sim.configure(true)).body.type).toBe('/app/v1/problems/drop_in_unavailable');
  });

  test('waits for the device for device_answer_timeout, then answers 504, and a late answer still sets the setting', async () => {
    const waits: number[] = [];
    let timeOut = () => {};
    const sim = await withDropIn(
      (seconds) =>
        new Promise((resolve) => {
          waits.push(seconds);
          timeOut = () => resolve();
        }),
    );
    let answer = (_answer: DropInAnswer) => {};
    sim.session.dropInReply = () => new Promise((resolve) => (answer = resolve));
    const asked = sim.configure(true);
    await flush();
    expect(waits).toEqual([SETTINGS.device_answer_timeout]);
    timeOut();
    const late = await asked;
    expect(late.status).toBe(504);
    expect(late.body).toMatchObject({ type: 'about:blank', title: 'Gateway Timeout', status: 504 });
    answer({ drop_in: { on: true } });
    await flush();
    expect((await sim.read()).drop_in).toEqual({ on: true, allowed: true });
  });

  test('a device removed from the home while the cloud waits for it: 404, as its read back is', async () => {
    const sim = await withDropIn();
    let answer = (_answer: DropInAnswer) => {};
    sim.session.dropInReply = () => new Promise((resolve) => (answer = resolve));
    const asked = sim.configure(true);
    await flush();
    expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
    answer({ drop_in: { on: true } });
    expect((await asked).status).toBe(404);
  });
});
