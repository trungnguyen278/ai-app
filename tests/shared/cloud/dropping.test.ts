// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the app API 1.17 for dropping in (Dropping in: Starting one, Ending
// one, The records): a start answered once the device has joined, with the person's own token for
// its room; a retry; the problems, in their order; every way that one ends, and what its record
// keeps; what the cloud does when what allowed one goes while it waits; who reads, ends and
// deletes the records; and how long the cloud keeps them.
import type { DeviceHello, DropInJoin, RoomGuest, SimulatedSettings } from '@/src/shared/cloud';

import { SETTINGS, type Body } from './simulated';
import { ID, UPDATING, withRobot } from './updating';

/** The hello of a robot that takes Drop Ins, its setting on, whose owner allows `privacy`. */
const DROPPING: DeviceHello = {
  ...UPDATING,
  link: '3.15',
  drop_in: { on: true },
  allowed_classes: ['informational', 'privacy'],
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Someone in a Drop In's room: how many times the room closed on them. */
class Guest implements RoomGuest {
  closings = 0;
  closed(): void {
    this.closings += 1;
  }
}

/** Linh's robot, which takes Drop Ins, its setting on, has said hello; Minh is a member. */
async function withDropIn(
  sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>,
  settings: Partial<SimulatedSettings> = {},
) {
  const sim = await withRobot(sleep, settings);
  expect(sim.hello(DROPPING)).toBe('hello');
  const base = `/app/v1/homes/${sim.home}/drop-ins`;
  const members = (
    await sim.send('GET', `/app/v1/homes/${sim.home}/members`, {
      token: sim.linh.access,
    })
  ).body.members as Body[];
  const idOf = (name: string) => members.find((member) => member.display_name === name)!.id;
  return {
    ...sim,
    base,
    minhId: idOf('Minh') as string,
    start: (token = sim.minh.access, key = sim.newKey(), json: unknown = { device_id: ID }) =>
      sim.send('POST', base, { token, json, headers: { 'idempotency-key': `"${key}"` } }),
    end: (id: unknown, token = sim.minh.access) => sim.send('POST', `${base}/${id}:end`, { token }),
    list: async (token = sim.linh.access) =>
      (await sim.send('GET', base, { token })).body.drop_ins as Body[],
    record: (id: unknown, token = sim.linh.access) => sim.send('GET', `${base}/${id}`, { token }),
    remove: (id: unknown, token = sim.linh.access) =>
      sim.send('DELETE', `${base}/${id}`, { token }),
    /** The type of a problem, as the app compares it. */
    problem: (answer: { status: number; body: Body }) => [answer.status, answer.body.type],
  };
}

type Sim = Awaited<ReturnType<typeof withDropIn>>;

/** The reason of the Drop In `id`'s record, as Linh reads it. */
async function reasonOf(sim: Sim, id: unknown) {
  return (await sim.record(id)).body.end_reason;
}

const UNAVAILABLE = '/app/v1/problems/drop_in_unavailable';
const NOT_ALLOWED = '/app/v1/problems/drop_in_not_allowed';
const BUSY = '/app/v1/problems/device_busy';

test('a start answers once the device has joined, with the person named to it, and a token for that room alone', async () => {
  const sim = await withDropIn();
  const started = await sim.start();
  expect(started.status).toBe(201);
  const dropIn = started.body;
  expect(sim.session.starts).toEqual([
    { conversation: dropIn.id, identity: `person-${sim.minhId}`, name: 'Minh' },
  ]);
  expect(dropIn).toMatchObject({
    device_id: ID,
    member_id: sim.minhId,
    display_name: 'Minh',
    media: { livekit: { url: SETTINGS.media } },
  });
  expect('end_time' in dropIn || 'end_reason' in dropIn).toBe(false);
  const { token } = (dropIn.media as { livekit: { token: string } }).livekit;
  // The token lets into that room alone, at the media server alone.
  const guest = new Guest();
  expect(sim.cloud.joinRoom('wss://elsewhere.invalid', token, guest)).toBeUndefined();
  expect(sim.cloud.joinRoom(SETTINGS.media, `${token}x`, guest)).toBeUndefined();
  expect(sim.cloud.joinRoom(SETTINGS.media, token, guest)).toBeDefined();
  expect(sim.cloud.guestsOf(dropIn.id as string)).toBe(1);
  // Ending it ends it on the device, `user`, and closes the room on those in it.
  const ended = await sim.end(dropIn.id);
  expect(ended.status).toBe(200);
  expect(ended.body).toMatchObject({ id: dropIn.id, end_reason: 'user' });
  expect(ended.body.end_time).toEqual(expect.any(String));
  expect('media' in ended.body).toBe(false);
  expect(sim.session.ends).toEqual([[dropIn.id, 'user']]);
  expect([guest.closings, sim.cloud.guestsOf(dropIn.id as string)]).toEqual([1, 0]);
  expect(sim.cloud.joinRoom(SETTINGS.media, token, new Guest())).toBeUndefined();
  // It is idempotent: one that has ended answers as it is, and the device hears no more.
  expect((await sim.end(dropIn.id)).body).toEqual(ended.body);
  expect(sim.session.ends).toHaveLength(1);
});

test('one that a guest leaves keeps its room for the others, and a room that a token never let into holds none', async () => {
  const sim = await withDropIn();
  const { body } = await sim.start();
  const { token } = (body.media as { livekit: { token: string } }).livekit;
  const leaving = new Guest();
  const staying = new Guest();
  sim.cloud.joinRoom(SETTINGS.media, token, leaving)!.leave();
  sim.cloud.joinRoom(SETTINGS.media, token, staying);
  expect(sim.cloud.guestsOf(body.id as string)).toBe(1);
  expect(sim.cloud.guestsOf('a-room-of-no-one')).toBe(0);
  await sim.end(body.id);
  expect([leaving.closings, staying.closings]).toEqual([0, 1]);
});

test('a retry with the same key gets the same Drop In: with a token made again while it lasts, without media once it has ended', async () => {
  const sim = await withDropIn();
  const key = sim.newKey();
  const first = await sim.start(sim.minh.access, key);
  const again = await sim.start(sim.minh.access, key);
  expect([again.status, again.body.id]).toEqual([201, first.body.id]);
  const tokenOf = (body: Body) => (body.media as { livekit: { token: string } }).livekit.token;
  expect(tokenOf(again.body)).not.toBe(tokenOf(first.body));
  expect(sim.session.starts).toHaveLength(1);
  // Both tokens let into the room.
  expect(sim.cloud.joinRoom(SETTINGS.media, tokenOf(first.body), new Guest())).toBeDefined();
  expect(sim.cloud.joinRoom(SETTINGS.media, tokenOf(again.body), new Guest())).toBeDefined();
  await sim.end(first.body.id);
  const late = await sim.start(sim.minh.access, key);
  expect([late.status, late.body.id, late.body.end_reason]).toEqual([201, first.body.id, 'user']);
  expect('media' in late.body).toBe(false);
  // A refusal's retry gets the refusal again, and the device is not asked again.
  const busy = sim.newKey();
  sim.session.joinReply = async () => ({ error: 'busy' });
  expect(sim.problem(await sim.start(sim.minh.access, busy))).toEqual([409, BUSY]);
  sim.session.joinReply = async () => ({ joined: true });
  expect(sim.problem(await sim.start(sim.minh.access, busy))).toEqual([409, BUSY]);
  expect(sim.session.starts).toHaveLength(2);
});

test('answers the first problem that holds: the roles, drop_in_unavailable, drop_in_not_allowed, device_busy, device_not_connected', async () => {
  const sim = await withDropIn();
  const outsider = await sim.signIn('Lan');
  expect((await sim.start(outsider.access)).status).toBe(404);
  sim.cloud.allowDropIn(false);
  expect(sim.problem(await sim.start())).toEqual([409, UNAVAILABLE]);
  sim.cloud.allowDropIn(true);
  // A device of 3.14 takes none.
  sim.hello({ ...DROPPING, link: '3.14' });
  expect(sim.problem(await sim.start())).toEqual([409, UNAVAILABLE]);
  // What the cloud knows of the setting and the class refuses without asking the device.
  sim.hello({ ...DROPPING, drop_in: { on: false } });
  expect(sim.problem(await sim.start())).toEqual([409, NOT_ALLOWED]);
  sim.hello({ ...DROPPING, allowed_classes: ['informational'] });
  expect(sim.problem(await sim.start())).toEqual([409, NOT_ALLOWED]);
  expect(sim.session.starts).toEqual([]);
  // One under way keeps the device busy, as the cloud knows without asking it.
  sim.hello(DROPPING);
  const under = await sim.start(sim.linh.access);
  expect(sim.problem(await sim.start())).toEqual([409, BUSY]);
  expect(sim.session.starts).toHaveLength(1);
  sim.cloud.disconnectDevice(sim.robot.key);
  // Still busy, while its device is away: the conversation outlives a lost connection.
  expect(sim.problem(await sim.start())).toEqual([409, BUSY]);
  sim.cloud.connectDevice(sim.robot.key, DROPPING, sim.session);
  await sim.end(under.body.id, sim.linh.access);
  sim.cloud.disconnectDevice(sim.robot.key);
  expect(sim.problem(await sim.start())).toEqual([409, '/app/v1/problems/device_not_connected']);
  // An identifier that names no device of the home is 404.
  sim.hello(DROPPING);
  const elsewhere = await sim.start(sim.minh.access, sim.newKey(), { device_id: sim.home });
  expect(elsewhere.status).toBe(404);
  // None of them left a record.
  expect((await sim.list()).map((record) => record.id)).toEqual([under.body.id]);
});

test('the device decides, and a refusal leaves no record: muted, busy, none taken, another error, and no answer in time, which the cloud ends', async () => {
  let timeOut = () => {};
  const waits: number[] = [];
  const sim = await withDropIn(
    (seconds, signal) =>
      new Promise((resolve) => {
        waits.push(seconds);
        timeOut = () => resolve();
        signal?.addEventListener('abort', () => resolve());
      }),
  );
  for (const [error, expected] of [
    ['not_allowed', [409, NOT_ALLOWED]],
    ['busy', [409, BUSY]],
    ['not_supported', [409, UNAVAILABLE]],
    ['storage_full', [502, 'about:blank']],
  ] as const) {
    sim.session.joinReply = async () => ({ error });
    expect(sim.problem(await sim.start())).toEqual([...expected]);
  }
  // A session with no side that takes a Drop In refuses it as one that takes none.
  sim.cloud.connectDevice(sim.robot.key, DROPPING, {});
  expect(sim.problem(await sim.start())).toEqual([409, UNAVAILABLE]);
  sim.cloud.connectDevice(sim.robot.key, DROPPING, sim.session);
  sim.session.joinReply = () => new Promise<DropInJoin>(() => {});
  const late = sim.start();
  await flush();
  expect(waits.at(-1)).toBe(SETTINGS.device_answer_timeout);
  timeOut();
  const answer = await late;
  expect(answer.status).toBe(504);
  expect(answer.body).toMatchObject({ type: 'about:blank', status: 504 });
  expect(sim.session.ends).toEqual([[sim.session.starts.at(-1)!.conversation, 'error']]);
  expect(await sim.list()).toEqual([]);
  // No room stays open: the device is not busy, and its first room lets no one in.
  sim.session.joinReply = async () => ({ joined: true });
  expect((await sim.start()).status).toBe(201);
});

test('a record keeps why it ended: the device, the switch, the person removed, their session ended, the device removed', async () => {
  const sim = await withDropIn();
  const rename = (name: string) =>
    sim.send('PATCH', sim.path, { token: sim.linh.access, json: { name } });
  expect((await rename('Bi')).status).toBe(200);
  // The device ends it: someone at it touched it, muted it, or its longest passed.
  const touched = (await sim.start()).body.id;
  // The record keeps the device's name then.
  expect((await rename('Bo')).status).toBe(200);
  expect((await sim.record(touched)).body.device_name).toBe('Bi');
  sim.cloud.endConversation(sim.robot.key, touched as string, 'muted');
  expect(await reasonOf(sim, touched)).toBe('muted');
  expect(sim.session.ends).toEqual([]);
  // The service's switch, turned off, ends each; `:end` then gets drop_in_unavailable, and the
  // records' requests do not.
  const switched = (await sim.start()).body.id;
  sim.cloud.allowDropIn(false);
  expect(await reasonOf(sim, switched)).toBe('not_allowed');
  expect(sim.session.ends.at(-1)).toEqual([switched, 'not_allowed']);
  expect(sim.problem(await sim.end(switched))).toEqual([409, UNAVAILABLE]);
  expect((await sim.list()).length).toBe(2);
  sim.cloud.allowDropIn(true);
  // The person's app's session, ended.
  const session = (await sim.start()).body.id;
  const sessions = await sim.send('GET', '/app/v1/account/sessions', { token: sim.minh.access });
  const [own] = sessions.body.sessions as Body[];
  const ended = await sim.send('DELETE', `/app/v1/account/sessions/${own.id}`, {
    token: sim.minh.access,
  });
  expect(ended.status).toBe(204);
  expect(await reasonOf(sim, session)).toBe('not_allowed');
  // The person removed from the home: the record stays the home's.
  const minh = await sim.signIn('Minh');
  const removed = (await sim.start(minh.access)).body.id;
  const removal = await sim.send('DELETE', `/app/v1/homes/${sim.home}/members/${sim.minhId}`, {
    token: sim.linh.access,
  });
  expect(removal.status).toBe(204);
  expect(await reasonOf(sim, removed)).toBe('not_allowed');
  expect(sim.session.ends.at(-1)).toEqual([removed, 'not_allowed']);
  // The device removed: the Drop In ends before its session does, with `bye` `revoked`.
  const gone = (await sim.start(sim.linh.access)).body.id;
  expect((await sim.send('DELETE', sim.path, { token: sim.linh.access })).status).toBe(204);
  expect(sim.session.ends.at(-1)).toEqual([gone, 'not_allowed']);
  expect(sim.session.byes).toEqual(['revoked']);
  expect(await reasonOf(sim, gone)).toBe('not_allowed');
  // The newest first, each with the device's name then, and the person's.
  const records = await sim.list();
  expect(records.map((record) => record.id)).toEqual([gone, removed, session, switched, touched]);
  expect(records.map((record) => record.display_name)).toEqual([
    'Linh',
    'Minh',
    'Minh',
    'Minh',
    'Minh',
  ]);
});

test("the device's end of a conversation that is not under way on it, or sent with no session, changes nothing", async () => {
  const sim = await withDropIn();
  const { id } = (await sim.start()).body;
  sim.cloud.endConversation(sim.robot.key, 'a-conversation-of-none', 'user');
  sim.cloud.disconnectDevice(sim.robot.key);
  sim.cloud.endConversation(sim.robot.key, id as string, 'user');
  expect('end_reason' in (await sim.record(id)).body).toBe(false);
});

test('what allowed one, gone while the cloud waits, ends it on the link, and the start answers as it would then, with no record', async () => {
  const goes: [string, (sim: Sim) => Promise<unknown>, number, string?][] = [
    ['the switch', async (sim) => sim.cloud.allowDropIn(false), 409, UNAVAILABLE],
    [
      'the person',
      (sim) =>
        sim.send('DELETE', `/app/v1/homes/${sim.home}/members/${sim.minhId}`, {
          token: sim.linh.access,
        }),
      404,
    ],
    ['the device', (sim) => sim.send('DELETE', sim.path, { token: sim.linh.access }), 404],
    [
      "the person's session",
      async (sim) => {
        const sessions = await sim.send('GET', '/app/v1/account/sessions', {
          token: sim.minh.access,
        });
        const [own] = sessions.body.sessions as Body[];
        return sim.send('DELETE', `/app/v1/account/sessions/${own.id}`, { token: sim.minh.access });
      },
      401,
    ],
  ];
  for (const [, go, status, type] of goes) {
    const sim = await withDropIn();
    let join = () => {};
    sim.session.joinReply = () =>
      new Promise<DropInJoin>((resolve) => {
        join = () => resolve({ joined: true });
      });
    const start = sim.start();
    await flush();
    await go(sim);
    join();
    const answer = await start;
    expect(answer.status).toBe(status);
    if (type !== undefined) expect(answer.body.type).toBe(type);
    expect(sim.session.ends).toEqual([[sim.session.starts[0].conversation, 'not_allowed']]);
    sim.cloud.allowDropIn(true);
    expect(await sim.list()).toEqual([]);
  }
});

test('once the device has joined, what the cloud sees first decides: 201, and it ends as one under way', async () => {
  const sim = await withDropIn();
  const started = await sim.start();
  sim.cloud.allowDropIn(false);
  expect(started.status).toBe(201);
  expect(await reasonOf(sim, started.body.id)).toBe('not_allowed');
});

test('the owner reads and ends every Drop In, a member only their own; the owner alone deletes a record', async () => {
  const sim = await withDropIn();
  const minhs = (await sim.start()).body.id;
  await sim.end(minhs);
  const linhs = (await sim.start(sim.linh.access)).body.id;
  // The newest first, and one under way has no end.
  expect((await sim.list()).map((record) => [record.id, record.end_reason])).toEqual([
    [linhs, undefined],
    [minhs, 'user'],
  ]);
  expect((await sim.list(sim.minh.access)).map((record) => record.id)).toEqual([minhs]);
  expect((await sim.record(linhs, sim.minh.access)).status).toBe(404);
  expect((await sim.end(linhs, sim.minh.access)).status).toBe(404);
  expect((await sim.record(minhs, sim.minh.access)).body.id).toBe(minhs);
  // Deleting is the owner's alone; another's record is 404 to a member, as reading it is.
  const own = await sim.remove(minhs, sim.minh.access);
  expect([own.status, own.body.type]).toEqual([403, '/app/v1/problems/role_required']);
  expect((await sim.remove(linhs, sim.minh.access)).status).toBe(404);
  // Deleting one under way ends it first, `user`, and then the record goes.
  expect((await sim.remove(linhs)).status).toBe(204);
  expect(sim.session.ends.at(-1)).toEqual([linhs, 'user']);
  expect((await sim.record(linhs)).status).toBe(404);
  expect((await sim.remove(linhs)).status).toBe(404);
  expect((await sim.list()).map((record) => record.id)).toEqual([minhs]);
});

test('the records come in pages, the newest first', async () => {
  const sim = await withDropIn();
  const ids: unknown[] = [];
  for (let n = 0; n < 3; n += 1) {
    const { id } = (await sim.start()).body;
    ids.push(id);
    await sim.end(id);
  }
  const first = await sim.send('GET', `${sim.base}?page_size=2`, { token: sim.linh.access });
  expect((first.body.drop_ins as Body[]).map((record) => record.id)).toEqual([ids[2], ids[1]]);
  const next = await sim.send(
    'GET',
    `${sim.base}?page_size=2&page_token=${first.body.next_page_token}`,
    { token: sim.linh.access },
  );
  expect((next.body.drop_ins as Body[]).map((record) => record.id)).toEqual([ids[0]]);
  expect(next.body.next_page_token).toBe('');
});

test('each record goes drop_in_retention after its start, but one under way; all go with the home', async () => {
  // A minute, which a Drop In outlasts, as none can outlast the 90 days of the configuration.
  const retention = 60;
  const sim = await withDropIn(undefined, { drop_in_retention: retention });
  const old = (await sim.start()).body.id;
  await sim.end(old);
  const long = (await sim.start(sim.linh.access)).body.id;
  sim.later(retention);
  const access = sim.linh.access;
  expect(await sim.list(access)).toHaveLength(2);
  sim.later(1);
  expect((await sim.list(access)).map((record) => record.id)).toEqual([long]);
  // The home's deletion, once Linh is alone in it, ends it, and its records go with the home.
  const removal = await sim.send('DELETE', `/app/v1/homes/${sim.home}/members/${sim.minhId}`, {
    token: access,
  });
  expect(removal.status).toBe(204);
  const { status } = await sim.send('POST', `/app/v1/homes/${sim.home}:delete`, {
    token: access,
    json: { id_token: await sim.fresh(sim.linh.person) },
  });
  expect(status).toBe(204);
  expect(sim.session.ends.at(-1)).toEqual([long, 'not_allowed']);
  expect(
    (sim.cloud as unknown as { state: { dropIns: Map<string, unknown> } }).state.dropIns.size,
  ).toBe(0);
});

describe('deleting the records of the Drop Ins that have ended at once (the app API 1.20)', () => {
  const deleteEnded = (sim: Sim, token = sim.linh.access) =>
    sim.send('POST', `${sim.base}:deleteEnded`, { token });

  test('deletes every record of a Drop In that has ended, and keeps one under way, which keeps its record once it ends', async () => {
    const sim = await withDropIn();
    for (let n = 0; n < 3; n += 1) {
      const { id } = (await sim.start()).body;
      await sim.end(id);
    }
    const linhs = (await sim.start(sim.linh.access)).body.id;
    const answer = await deleteEnded(sim);
    expect([answer.status, answer.body]).toEqual([204, {}]);
    // The cloud answers once they are deleted: a list read after the answer holds none of them.
    expect((await sim.list()).map((record) => [record.id, record.end_time])).toEqual([
      [linhs, undefined],
    ]);
    // The Drop In under way went on: nothing ended it.
    expect(sim.session.ends.filter(([id]) => id === linhs)).toEqual([]);
    await sim.end(linhs, sim.linh.access);
    expect((await sim.list()).map((record) => [record.id, record.end_reason])).toEqual([
      [linhs, 'user'],
    ]);
  });

  test('answers 204 also when there is none, and a retry deletes only what has ended since', async () => {
    const sim = await withDropIn();
    expect((await deleteEnded(sim)).status).toBe(204);
    const first = (await sim.start()).body.id;
    expect((await deleteEnded(sim)).status).toBe(204);
    expect((await sim.list()).map((record) => record.id)).toEqual([first]);
    await sim.end(first);
    expect((await deleteEnded(sim)).status).toBe(204);
    expect(await sim.list()).toEqual([]);
  });

  test('leaves a Drop In that waits for its device, which has no record yet, as it is', async () => {
    let join: () => void = () => undefined;
    const sim = await withDropIn();
    sim.session.joinReply = () =>
      new Promise((resolve) => {
        join = () => resolve({ joined: true });
      });
    const starting = sim.start();
    await flush();
    expect((await deleteEnded(sim)).status).toBe(204);
    join();
    const started = await starting;
    expect(started.status).toBe(201);
    expect((await sim.list()).map((record) => record.id)).toEqual([started.body.id]);
  });

  test("is the owner's alone, also for a member's own records, and the service's switch does not stop it", async () => {
    const sim = await withDropIn();
    const minhs = (await sim.start()).body.id;
    await sim.end(minhs);
    const refused = await deleteEnded(sim, sim.minh.access);
    expect([refused.status, refused.body.type]).toEqual([403, '/app/v1/problems/role_required']);
    expect((await sim.list(sim.minh.access)).map((record) => record.id)).toEqual([minhs]);
    // Someone outside the home learns nothing of it.
    const bao = await sim.signIn('Bao');
    expect((await deleteEnded(sim, bao.access)).status).toBe(404);
    expect((await sim.send('POST', `${sim.base}:deleteEnded`)).status).toBe(401);
    sim.cloud.allowDropIn(false);
    expect((await deleteEnded(sim)).status).toBe(204);
    expect(await sim.list()).toEqual([]);
  });

  test("deletes the home's records only", async () => {
    const sim = await withDropIn();
    const linhs = (await sim.start(sim.linh.access)).body.id;
    await sim.end(linhs, sim.linh.access);
    // A home of Minh's own, whose records stay.
    const other = (await sim.createHome(sim.minh.access)).body.id as string;
    expect(
      (
        await sim.send('POST', `/app/v1/homes/${other}/drop-ins:deleteEnded`, {
          token: sim.minh.access,
        })
      ).status,
    ).toBe(204);
    expect((await sim.list()).map((record) => record.id)).toEqual([linhs]);
  });
});
