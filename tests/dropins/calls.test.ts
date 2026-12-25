// SPDX-License-Identifier: MIT
// A Drop In from the app, from its start to its end (the app API 1.17, Dropping in): the steps as
// the API orders them, the person's hanging up at each, the ways that the room is lost, and one at
// a time.
import { Refused, Waits, type CloudClient } from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

import { Calls, type Call, type Callee } from '@/src/dropins/services/call';
import type { Media, Microphone, Room, RoomAccess } from '@/src/dropins/ports/media';

const CALLEE: Callee = { homeId: 'home', deviceId: 'bi', name: 'Bi' };
const ACCESS = { url: 'wss://media.example', token: 'a-room-token' };
const STARTED: App.DropIn = {
  id: 'drop-in',
  device_id: 'bi',
  member_id: 'linh',
  display_name: 'Linh',
  start_time: '2026-12-24T08:00:00Z',
  media: { livekit: ACCESS },
};
const ENDED = (reason: string): App.DropIn => ({
  ...STARTED,
  media: undefined,
  end_time: '2026-12-24T08:01:00Z',
  end_reason: reason,
});

/** A promise that the test settles. */
function later<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** The cloud's side, as the store asks it: each request noted, each answered as the test says. */
class Cloud {
  readonly asked: string[] = [];
  start: () => Promise<App.DropIn> = async () => STARTED;
  end: () => Promise<App.DropIn> = async () => ENDED('user');
  read: () => Promise<App.DropIn> = async () => STARTED;

  startDropIn(homeId: string, deviceId: string): Promise<App.DropIn> {
    this.asked.push(`start ${homeId} ${deviceId}`);
    return this.start();
  }

  endDropIn(homeId: string, id: string): Promise<App.DropIn> {
    this.asked.push(`end ${homeId} ${id}`);
    return this.end();
  }

  dropIn(homeId: string, id: string): Promise<App.DropIn> {
    this.asked.push(`read ${homeId} ${id}`);
    return this.read();
  }
}

/** The phone's room, which notes what is done to it, in order with the cloud's requests. */
class FakeRoom implements Room {
  muteAnswer: () => Promise<void> = async () => {};
  constructor(private readonly asked: string[]) {}

  setMuted(muted: boolean): Promise<void> {
    this.asked.push(`mute ${muted}`);
    return this.muteAnswer();
  }

  async leave(): Promise<void> {
    this.asked.push('leave');
  }
}

class FakeMedia implements Media {
  readonly supported = true;
  readonly accesses: RoomAccess[] = [];
  closed: () => void = () => {};
  readonly room: FakeRoom;
  joining: () => Promise<void> = async () => {};

  constructor(private readonly asked: string[]) {
    this.room = new FakeRoom(asked);
  }

  async askMicrophone(): Promise<Microphone> {
    return 'granted';
  }

  async hasMicrophone(): Promise<boolean> {
    return true;
  }

  async join(access: RoomAccess, closed: () => void): Promise<Room> {
    this.asked.push('join');
    this.accesses.push(access);
    this.closed = closed;
    await this.joining();
    return this.room;
  }
}

afterEach(() => jest.restoreAllMocks());

function setUp() {
  const cloud = new Cloud();
  const media = new FakeMedia(cloud.asked);
  const recorded: Callee[] = [];
  const refused: Callee[] = [];
  const waits = new Waits();
  const calls = new Calls(media, waits, {
    recorded: (callee) => void recorded.push(callee),
    refused: (callee) => void refused.push(callee),
  });
  const shown: (Call | null)[] = [];
  calls.subscribe(() => shown.push(calls.call));
  const start = () => calls.start(cloud as unknown as CloudClient, CALLEE);
  return { cloud, media, calls, waits, recorded, refused, shown, start };
}

const phases = (shown: (Call | null)[]) => shown.map((call) => call?.phase ?? null);

test('a start shows it starting, joins the room that the cloud gives at once, and goes live, unmuted', async () => {
  const { cloud, media, calls, recorded, shown, start } = setUp();
  expect(calls.call).toBeNull();
  await start();
  expect(cloud.asked).toEqual(['start home bi', 'join']);
  expect(media.accesses).toEqual([ACCESS]);
  expect(phases(shown)).toEqual(['starting', 'live']);
  expect(calls.call).toEqual({ phase: 'live', callee: CALLEE, muted: false });
  expect(calls.busy).toBe(true);
  // The home's records change once it is under way.
  expect(recorded).toEqual([CALLEE]);
});

test('hanging up leaves the room, then ends it in the cloud, with the reason that the cloud gives', async () => {
  const { cloud, calls, recorded, start } = setUp();
  await start();
  calls.hangUp();
  expect(calls.call).toEqual({ phase: 'ending', callee: CALLEE, hungUp: true });
  // A second press does nothing more.
  calls.hangUp();
  await flush();
  expect(cloud.asked).toEqual(['start home bi', 'join', 'leave', 'end home drop-in']);
  expect(calls.call).toEqual({
    phase: 'ended',
    callee: CALLEE,
    end: { kind: 'ended', reason: 'user' },
    hungUp: true,
  });
  expect(calls.busy).toBe(false);
  expect(recorded).toEqual([CALLEE, CALLEE]);
  // One that had ended already, as the device's mute ended it, answers its own reason.
  const other = setUp();
  other.cloud.end = async () => ENDED('muted');
  await other.start();
  other.calls.hangUp();
  await flush();
  expect(other.calls.call).toMatchObject({ end: { kind: 'ended', reason: 'muted' } });
  // A cloud that does not answer leaves it ended, with no reason the app knows.
  const silent = setUp();
  silent.cloud.end = async () => {
    throw new Error('unreachable');
  };
  await silent.start();
  silent.calls.hangUp();
  await flush();
  expect(silent.calls.call).toMatchObject({
    phase: 'ended',
    end: { kind: 'ended', reason: undefined },
  });
});

test('a start that the cloud refuses ends at once, with no room, no end and no change to the records', async () => {
  const { cloud, calls, waits, recorded, refused, start } = setUp();
  const error = new Error('device_busy');
  cloud.start = async () => {
    throw error;
  };
  await start();
  expect(cloud.asked).toEqual(['start home bi']);
  expect(calls.call).toEqual({
    phase: 'ended',
    callee: CALLEE,
    end: { kind: 'refused', error },
    hungUp: false,
  });
  expect(recorded).toEqual([]);
  // The page is behind what the cloud knows of the device, which is read again; and no wait.
  expect(refused).toEqual([CALLEE]);
  expect(waits.on(CALLEE.deviceId, 'startDropIn')).toBeUndefined();
});

test('a start refused past a rate keeps when to ask again on that device, from when the answer came', async () => {
  const { cloud, calls, waits, refused, start } = setUp();
  const now = Date.UTC(2026, 11, 25, 18, 0, 0);
  jest.spyOn(Date, 'now').mockReturnValue(now);
  cloud.start = async () => {
    throw new Refused('startDropIn', 429, 'about:blank', 36);
  };
  await start();
  expect(refused).toEqual([CALLEE]);
  expect(waits.on(CALLEE.deviceId, 'startDropIn')).toEqual({ seconds: 36, until: now + 36_000 });
  expect(waits.on('another device', 'startDropIn')).toBeUndefined();
  expect(waits.on(CALLEE.deviceId, 'dropInOn')).toBeUndefined();
  // A start that succeeds later leaves the wait as it was, which has passed by then.
  calls.dismiss();
  cloud.start = async () => STARTED;
  await start();
  expect(waits.on(CALLEE.deviceId, 'startDropIn')).toEqual({ seconds: 36, until: now + 36_000 });
});

test('hanging up one that has ended, its screen still shown, changes nothing; once dismissed, the next starts', async () => {
  const { cloud, calls, shown, start } = setUp();
  const error = new Error('device_busy');
  cloud.start = async () => {
    throw error;
  };
  await start();
  const ended = calls.call;
  // The call screen hangs up as it goes, and then dismisses the Drop In.
  calls.hangUp();
  expect(calls.call).toBe(ended);
  expect(phases(shown)).toEqual(['starting', 'ended']);
  calls.dismiss();
  expect(calls.call).toBeNull();
  cloud.start = async () => STARTED;
  await start();
  expect(calls.call).toEqual({ phase: 'live', callee: CALLEE, muted: false });
  expect(cloud.asked).toEqual(['start home bi', 'start home bi', 'join']);
});

test("a start answered without the room, as a retry's once it has ended, ends with its reason, and joins none", async () => {
  const { cloud, calls, recorded, start } = setUp();
  cloud.start = async () => ENDED('not_allowed');
  await start();
  expect(cloud.asked).toEqual(['start home bi']);
  expect(calls.call).toMatchObject({
    phase: 'ended',
    end: { kind: 'ended', reason: 'not_allowed' },
  });
  expect(recorded).toEqual([CALLEE]);
});

test('hanging up while it starts shows it ending, and ends it once the cloud answers, without joining', async () => {
  const { cloud, calls, start } = setUp();
  const answer = later<App.DropIn>();
  cloud.start = () => answer.promise;
  const started = start();
  await flush();
  calls.hangUp();
  expect(calls.call).toEqual({ phase: 'ending', callee: CALLEE, hungUp: true });
  answer.resolve(STARTED);
  await started;
  expect(cloud.asked).toEqual(['start home bi', 'end home drop-in']);
  expect(calls.call).toMatchObject({ phase: 'ended', end: { kind: 'ended', reason: 'user' } });
});

test('hanging up while the phone joins leaves the room once it is in it, and ends it', async () => {
  const { cloud, media, calls, start } = setUp();
  const joined = later<void>();
  media.joining = () => joined.promise;
  const started = start();
  await flush();
  calls.hangUp();
  joined.resolve();
  await started;
  expect(cloud.asked).toEqual(['start home bi', 'join', 'leave', 'end home drop-in']);
  expect(calls.call).toMatchObject({ phase: 'ended', hungUp: true });
});

test('a room that the phone cannot join is lost: the app ends the Drop In in the cloud', async () => {
  const { cloud, media, calls, recorded, start } = setUp();
  media.joining = async () => {
    throw new Error('media: the room refused the join');
  };
  await start();
  expect(cloud.asked).toEqual(['start home bi', 'join', 'end home drop-in']);
  // Lost, whatever the cloud's end says.
  expect(calls.call).toEqual({
    phase: 'ended',
    callee: CALLEE,
    end: { kind: 'lost' },
    hungUp: false,
  });
  expect(recorded).toEqual([CALLEE, CALLEE]);
});

test('mute and unmute in the room; what the room refuses leaves it as it was', async () => {
  const { cloud, media, calls, start } = setUp();
  // Not before it is under way.
  await calls.setMuted(true);
  await start();
  await calls.setMuted(true);
  expect(calls.call).toEqual({ phase: 'live', callee: CALLEE, muted: true });
  await calls.setMuted(false);
  expect(calls.call).toMatchObject({ phase: 'live', muted: false });
  media.room.muteAnswer = async () => {
    throw new Error('media: no track');
  };
  await calls.setMuted(true);
  expect(calls.call).toMatchObject({ phase: 'live', muted: false });
  // A mute that answers once the person has hung up changes nothing of the end.
  const muting = later<void>();
  const ending = later<App.DropIn>();
  media.room.muteAnswer = () => muting.promise;
  cloud.end = () => ending.promise;
  const muted = calls.setMuted(true);
  calls.hangUp();
  muting.resolve();
  await muted;
  expect(calls.call).toEqual({ phase: 'ending', callee: CALLEE, hungUp: true });
  ending.resolve(ENDED('user'));
  await flush();
  expect(calls.call?.phase).toBe('ended');
  expect(cloud.asked.filter((step) => step.startsWith('mute'))).toEqual([
    'mute true',
    'mute false',
    'mute true',
    'mute true',
  ]);
});

test('a room that closes: the app reads the Drop In, and shows the reason of one that the cloud ended', async () => {
  const { cloud, media, calls, recorded, start } = setUp();
  await start();
  cloud.read = async () => ENDED('longest');
  media.closed();
  expect(calls.call).toEqual({ phase: 'ending', callee: CALLEE, hungUp: false });
  await flush();
  expect(cloud.asked).toEqual(['start home bi', 'join', 'read home drop-in']);
  expect(calls.call).toEqual({
    phase: 'ended',
    callee: CALLEE,
    end: { kind: 'ended', reason: 'longest' },
    hungUp: false,
  });
  expect(recorded).toEqual([CALLEE, CALLEE]);
  // Closed again, as a room is not, nothing changes.
  media.closed();
  await flush();
  expect(cloud.asked).toHaveLength(3);
});

test('a room lost while the cloud holds the Drop In under way, or that the app cannot read: the app ends it, lost', async () => {
  for (const read of [
    async () => STARTED,
    async (): Promise<App.DropIn> => {
      throw new Error('unreachable');
    },
  ]) {
    const { cloud, media, calls, start } = setUp();
    await start();
    cloud.read = read;
    media.closed();
    await flush();
    // The phone has left the room already: it does not leave it again.
    expect(cloud.asked).toEqual(['start home bi', 'join', 'read home drop-in', 'end home drop-in']);
    expect(calls.call).toMatchObject({ phase: 'ended', end: { kind: 'lost' } });
  }
});

test('a room that closes while the phone joins it is read once the Drop In shows under way', async () => {
  const { cloud, media, calls, start } = setUp();
  cloud.read = async () => ENDED('no_person');
  media.joining = async () => media.closed();
  await start();
  expect(cloud.asked).toEqual(['start home bi', 'join', 'read home drop-in']);
  expect(calls.call).toMatchObject({ phase: 'ended', end: { kind: 'ended', reason: 'no_person' } });
});

test('hanging up while the app reads a closed room keeps that the person hung up', async () => {
  const { cloud, media, calls, start } = setUp();
  await start();
  const read = later<App.DropIn>();
  cloud.read = () => read.promise;
  media.closed();
  calls.hangUp();
  expect(calls.call).toEqual({ phase: 'ending', callee: CALLEE, hungUp: true });
  read.resolve(ENDED('user'));
  await flush();
  expect(calls.call).toMatchObject({ phase: 'ended', hungUp: true });
});

test('one at a time: no other start while one lasts, and one dismissed under way is forgotten once it has ended', async () => {
  const { cloud, calls, shown, start } = setUp();
  await start();
  await start();
  expect(cloud.asked.filter((step) => step.startsWith('start'))).toHaveLength(1);
  // One under way is kept as its screen goes, until it has ended, which no screen shows then.
  calls.dismiss();
  expect(calls.call?.phase).toBe('live');
  calls.hangUp();
  await flush();
  expect(calls.call).toBeNull();
  expect(phases(shown)).toEqual(['starting', 'live', 'ending', null]);
  // Nor is one that is not there dismissed, or hung up.
  calls.dismiss();
  calls.hangUp();
  expect(shown).toHaveLength(4);
  await start();
  expect(calls.call?.phase).toBe('live');
});

test('its screen gone while it starts, a start refused past a rate is forgotten as it ends, its wait held', async () => {
  const { cloud, calls, waits, refused, shown, start } = setUp();
  const answer = later<App.DropIn>();
  cloud.start = () => answer.promise;
  const started = start();
  await flush();
  // The call screen hangs up as it goes, and then dismisses the Drop In.
  calls.hangUp();
  calls.dismiss();
  expect(calls.call).toEqual({ phase: 'ending', callee: CALLEE, hungUp: true });
  answer.reject(new Refused('startDropIn', 429, 'about:blank', 36));
  await started;
  expect(calls.call).toBeNull();
  expect(calls.busy).toBe(false);
  expect(phases(shown)).toEqual(['starting', 'ending', null]);
  expect(waits.on(CALLEE.deviceId, 'startDropIn')?.seconds).toBe(36);
  expect(refused).toEqual([CALLEE]);
});

test('a watcher that unsubscribes hears no more', async () => {
  const { calls, start } = setUp();
  let heard = 0;
  const stop = calls.subscribe(() => {
    heard += 1;
  });
  await start();
  stop();
  calls.hangUp();
  await flush();
  expect(heard).toBe(2);
});
