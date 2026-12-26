// SPDX-License-Identifier: MIT
// The studio's simulated devices on the cloud link: each reaches its server as the robot's link
// does, at its next attempt after it signs a registration, and says that it connects meanwhile;
// since 3.17 (Held for its home), each request for a token names the registration that the device
// signed last, and, held by its home, it asks again in its band, until its home confirms it or
// removes it. What a device keeps from one session to the next, and the studio's way to have it
// lose what it keeps (ai-platform ADR-0032, Context), after which a set-up from outside its home
// leaves it held.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { cryptoRandom } from '@/src/shared/bytes';
import type { CloudClient } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import {
  greet,
  RadioProvider,
  SimulatedDevicesScreen,
  type DeviceServer,
  type SimulatedDevice,
  type SimulatedDeviceOptions,
} from '@/src/setup';

import { signedIn } from '../account/render';
import { renderScreen } from '../render';
import { Clock } from '../shared/clock';
import { HOME, listed, scan, world } from './world';

/** The devices' reconnect_max, in seconds: the longest wait between their attempts. */
const LONGEST = 10;
/** The seconds that a device's screen says that it connects after set-up: more than LONGEST. */
const BIND = 20;
/** The seconds of each step of an install. */
const STEP = 2;
const NOTES = 'https://github.com/trungnguyen278/ai-robot/releases/tag/v0.1.0';
const { server: SERVER } = runtimeSettings().cloud.simulated;
/** A fraction of a device's wait: nothing of it. */
const AT_ONCE = new Uint8Array(4);
/** A fraction of a device's wait: half of it. */
const HALF = Uint8Array.of(0x80, 0, 0, 0);
/** A fraction of a device's wait: nearly all of it. */
const ALL = Uint8Array.of(0xff, 0xff, 0xff, 0xff);

/** Randomness, but for the draws of four bytes that a test queues: a fraction of a device's wait
 * before its next attempt. */
function steered() {
  const queued: Uint8Array[] = [];
  const random = (count: number) =>
    (count === 4 ? queued.shift() : undefined) ?? cryptoRandom(count);
  return { random, queued };
}

/** Linh's home and a device in set-up on the open network, with the test's clock, randomness and
 * line to its server, and updates, with `updates`; and Minh, signed in, with a home of his own. */
async function nearby(options: SimulatedDeviceOptions = {}, updates = false) {
  const clock = new Clock();
  const draws = steered();
  const line: { up: boolean; cloud?: DeviceServer } = { up: true };
  const made = await world({
    devices: [
      {
        joined: 'Quán cà phê',
        reach: (server) => (line.up && server === SERVER ? line.cloud : undefined),
        reconnect_max: LONGEST,
        bind_timeout: BIND,
        schedule: clock.schedule,
        random: draws.random,
        ...(updates ? { updates: { step: STEP, schedule: clock.schedule } } : {}),
        ...options,
      },
    ],
  });
  line.cloud = made.cloud;
  const [device] = made.devices;
  const minh = await signedIn('Minh', made.cloud);
  const minhs = await minh.api.createHome({ ...HOME, name: 'Nhà Minh' });
  return { ...made, device, id: device.id.toLowerCase(), clock, draws, line, minh, minhs };
}

/** The device, added to Linh's home, and bound at its next attempt after its registration, due at
 * once. */
async function added(options: SimulatedDeviceOptions = {}, updates = false) {
  const made = await nearby(options, updates);
  const { flow } = made.start();
  made.draws.queued.push(AT_ONCE);
  await scan(flow, made.device);
  expect(flow.current()).toMatchObject({ step: 'added' });
  made.clock.pass(0);
  expect(made.device.bound).toBe(true);
  return made;
}

/** The studio publishes a release, which the device installs by itself: its version. */
function install({ device, clock }: { device: SimulatedDevice; clock: Clock }): string {
  const version = device.publishUpdate(NOTES);
  if (version === undefined) throw new Error('no release published');
  clock.pass(5 * STEP);
  expect(device.info()).toMatchObject({ device: { software: version } });
  return version;
}

/** Linh's device, which lost what it kept, set up from Minh's home: taken, its next attempt after
 * Minh's registration due at once, and not made yet. With `updates`, it installed a release
 * before, whose version this gives; `before` runs as it loses what it kept. */
async function taken(updates = false, before?: (made: Awaited<ReturnType<typeof added>>) => void) {
  const made = await added({}, updates);
  const version = updates ? install(made) : undefined;
  before?.(made);
  made.device.loseData();
  const { flow } = made.start({ api: made.minh.api, home: made.minhs });
  const networks = await scan(flow, made.device);
  made.draws.queued.push(AT_ONCE);
  await flow.choose(listed(networks, 'Quán cà phê'));
  expect(flow.current()).toMatchObject({ step: 'failed', failure: 'taken' });
  return { ...made, version };
}

/** The device taken, held by Linh's home, as it learns at its next attempt, with no session
 * running: set-up, which it opened by itself as it lost what it kept, closes. */
async function held(updates = false, before?: (made: Awaited<ReturnType<typeof added>>) => void) {
  const made = await taken(updates, before);
  made.clock.pass(0);
  expect(made.device.held).toBe(true);
  return made;
}

describe("a device reaches its server as the robot's link does (ai-robot adapters/websocket/cloud.py, _turn)", () => {
  test('after its registration, it asks at its next attempt, drawn up to reconnect_max, and says that it connects until its server accepts it', async () => {
    const made = await nearby();
    const { device, clock } = made;
    const { flow } = made.start();
    made.draws.queued.push(HALF);
    await scan(flow, device);
    expect(flow.current()).toMatchObject({ step: 'added' });
    // Set-up is over, and it asked nothing as it finished.
    expect([device.bound, device.open, device.connecting]).toEqual([false, false, true]);
    expect(clock.waits).toEqual([LONGEST / 2, BIND]);
    clock.pass(LONGEST / 2);
    expect([device.bound, device.connecting, clock.pending]).toEqual([true, false, 0]);
    expect((await made.api.devices(made.home.id)).devices[0]).toMatchObject({ connected: true });
  });

  test('an attempt before the app relays its registration finds its server without it: another follows, and set-up stays as it is', async () => {
    const made = await nearby();
    const { device, clock, api } = made;
    const early = Object.create(api) as CloudClient;
    early.registerDevice = async (homeId, registration) => {
      const { code } = device.secret;
      clock.pass(0);
      expect([device.bound, device.open, device.secret.code]).toEqual([false, true, code]);
      expect(clock.pending).toBe(1);
      return api.registerDevice(homeId, registration);
    };
    const { flow } = made.start({ api: early });
    made.draws.queued.push(AT_ONCE);
    await scan(flow, device);
    expect(flow.current()).toMatchObject({ step: 'added' });
    clock.pass(LONGEST);
    expect([device.bound, device.connecting]).toEqual([true, false]);
  });

  test("accepted before set-up finishes, it does not say that it connects as set-up closes, out of its server's reach too", async () => {
    const made = await nearby();
    const { device, clock, api, line } = made;
    const late = Object.create(api) as CloudClient;
    late.registerDevice = async (homeId, registration) => {
      const answer = await api.registerDevice(homeId, registration);
      clock.pass(0);
      // Bound, set-up stays open for the session under way.
      expect([device.bound, device.open]).toEqual([true, true]);
      // Its server is out of reach as set-up finishes: it cannot connect again at once.
      line.up = false;
      return answer;
    };
    const { flow } = made.start({ api: late });
    made.draws.queued.push(AT_ONCE);
    await scan(flow, device);
    expect(flow.current()).toMatchObject({ step: 'added' });
    expect([device.bound, device.open, device.connecting]).toEqual([true, false, false]);
  });

  test("out of its server's reach, it keeps trying, and says that it connects for bind_timeout at most", async () => {
    const made = await nearby();
    const { device, clock, line } = made;
    line.up = false;
    const { flow } = made.start();
    await scan(flow, device);
    expect([device.bound, device.connecting]).toEqual([false, true]);
    clock.pass(BIND);
    expect([device.bound, device.open, device.connecting, clock.pending]).toEqual([
      false,
      false,
      false,
      1,
    ]);
    line.up = true;
    clock.pass(LONGEST);
    expect([device.bound, clock.pending]).toEqual([true, 0]);
  });
});

describe('a device loses what it keeps, as when its card is replaced (ai-platform ADR-0032, Context)', () => {
  test('it forgets its home, its networks and its settings, keeps its identifier, its key and its software, ends the session under way, and starts again in set-up', async () => {
    const made = await added({ attempts: 2 }, true);
    const { device, api, home } = made;
    const version = install(made);
    expect([device.languages, device.timeZone]).toEqual([HOME.languages, HOME.time_zone]);
    // Another release, whose install is under way.
    device.publishUpdate(NOTES);
    made.clock.pass(0);
    expect(made.clock.pending).toBe(1);
    // A session under way, after a failed attempt.
    device.openSetUp();
    device.failed();
    const { flow } = made.start();
    expect((await scan(flow, device)).step).toBe('networks');
    expect(device.advertising).toBe(false);
    const { publicKey, secret } = device;
    device.loseData();
    expect(device.info()).toEqual({
      device: expect.objectContaining({
        id: device.id,
        software: version,
        languages: ['en'],
        time_zone: 'UTC',
      }),
      bound: false,
      network: { state: 'disconnected' },
    });
    expect(device.publicKey).toEqual(publicKey);
    // The install stopped with its session.
    expect(made.clock.pending).toBe(0);
    expect([device.server, device.held, device.finished, device.updater]).toEqual([
      null,
      false,
      false,
      null,
    ]);
    // In set-up again, with a new code, its failed attempts forgotten.
    expect(device.advertising).toBe(true);
    expect(device.secret).not.toEqual(secret);
    device.failed();
    expect(device.open).toBe(true);
    // Its server saw it go.
    expect((await api.devices(home.id)).devices[0]).toMatchObject({ connected: false });
  });

  test('set up again by its own home, it is bound at its next attempt, and says that it connects until then', async () => {
    const made = await added();
    const { device, api, home, clock } = made;
    device.loseData();
    const { flow } = made.start();
    const networks = await scan(flow, device);
    expect(listed(networks, 'Quán cà phê')).toMatchObject({ saved: false });
    await flow.choose(listed(networks, 'Quán cà phê'));
    expect(flow.current()).toMatchObject({ step: 'added', added: false });
    expect([device.bound, device.held, device.open, device.connecting]).toEqual([
      false,
      false,
      false,
      true,
    ]);
    clock.pass(LONGEST);
    expect([device.bound, device.held, device.connecting, clock.pending]).toEqual([
      true,
      false,
      false,
      0,
    ]);
    const [shown] = (await api.devices(home.id)).devices;
    expect(shown.connected).toBe(true);
    expect('held' in shown).toBe(false);
  });

  test('its settings go, and it is idle as it starts again, on its charger or off it', async () => {
    const made = await added({}, true);
    const { device, clock } = made;
    const before = device.updater;
    if (before === null) throw new Error('no updates');
    before.setPrivacy(false);
    before.setMuted(true);
    before.setBusy(true);
    before.setCharging(false);
    device.loseData();
    const { flow } = made.start();
    await flow.choose(listed(await scan(flow, device), 'Quán cà phê'));
    clock.pass(LONGEST);
    const after = device.updater;
    expect([after?.privacy, after?.muted, after?.busy, after?.charging]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});

describe('set up from outside its home, it is held (the cloud link 3.17, Held for its home)', () => {
  test('taken, it learns at its next attempt that its home holds it, which its home sees, and asks again in its band', async () => {
    const { device, api, home, clock } = await taken();
    expect([device.bound, device.held, device.open]).toEqual([false, false, true]);
    clock.pass(0);
    expect([device.bound, device.held]).toEqual([false, true]);
    expect((await api.devices(home.id)).devices[0]).toMatchObject({
      held: true,
      connected: false,
    });
    const band = clock.waits.at(-1) ?? 0;
    expect(band).toBeGreaterThanOrEqual(LONGEST / 2);
    expect(band).toBeLessThan(LONGEST);
  });

  test('set-up that it opened by itself closes as it learns of the hold, and it says that it connects for bind_timeout (ai-robot ADR-0038, decision 2)', async () => {
    const { device, clock } = await held();
    expect([device.open, device.advertising, device.connecting]).toEqual([false, false, true]);
    clock.pass(BIND);
    expect([device.held, device.open, device.connecting]).toEqual([true, false, false]);
  });

  test('set-up that its owner asked for stays open as it learns of the hold', async () => {
    const { device, clock } = await taken();
    // Open already, set-up stays so, for the owner now.
    device.openSetUp();
    clock.pass(0);
    expect([device.held, device.open]).toEqual([true, true]);
  });

  test('a hold learnt while a session runs leaves set-up open, and a request that finds it again closes nothing', async () => {
    const { device, clock } = await taken();
    const link = device.connect();
    await greet(link, { random: cryptoRandom, settings: runtimeSettings().setup });
    clock.pass(0);
    expect([device.held, device.open]).toEqual([true, true]);
    await link.close();
    expect(device.advertising).toBe(true);
    clock.pass(LONGEST);
    expect([device.held, device.open]).toEqual([true, true]);
  });

  test('a choice made on it while held stays as a request finds the hold again, as the robot forgets on a change of its binding alone (ai-robot modules/updates.py, _on_binding)', async () => {
    const { device, clock } = await held(true);
    const updater = device.updater;
    if (updater === null) throw new Error('no updates');
    updater.automatic = false;
    clock.pass(LONGEST);
    expect([device.held, updater.automatic]).toEqual([true, false]);
  });

  test('each wait is drawn anew, from half of reconnect_max up to all of it', async () => {
    const { clock, draws } = await held();
    draws.queued.push(AT_ONCE);
    clock.pass(clock.waits.at(-1) ?? 0);
    expect(clock.waits.at(-1)).toBe(LONGEST / 2);
    draws.queued.push(Uint8Array.of(0xff, 0xff, 0xff, 0xff));
    clock.pass(LONGEST / 2);
    expect(clock.waits.at(-1)).toBeLessThan(LONGEST);
    expect(clock.waits.at(-1)).toBeGreaterThan(LONGEST - 1e-6);
  });

  test("out of its server's reach, it keeps asking in its band", async () => {
    const { device, api, home, id, clock, line } = await held();
    line.up = false;
    clock.pass(LONGEST);
    // Its next request, and the end of its word that it connects, wait.
    expect([device.held, clock.pending]).toEqual([true, 2]);
    line.up = true;
    await api.confirmDevice(home.id, id);
    clock.pass(LONGEST);
    expect([device.bound, clock.pending]).toEqual([true, 0]);
  });

  test('confirmed by its home, it is bound at its next request', async () => {
    const { device, api, home, id, clock } = await held();
    await api.confirmDevice(home.id, id);
    expect([device.bound, device.held]).toEqual([false, true]);
    clock.pass(LONGEST);
    expect([device.bound, device.held, device.open, device.connecting, clock.pending]).toEqual([
      true,
      false,
      false,
      false,
      0,
    ]);
    const [shown] = (await api.devices(home.id)).devices;
    expect(shown).toMatchObject({ connected: true, setup: { open: false } });
    expect('held' in shown).toBe(false);
  });

  test('confirmed while a session runs, it is bound, and set-up stays open for the session', async () => {
    const { device, api, home, id, clock } = await held();
    // Its owner opens set-up on it; an app greets it, and goes no further: a set-up of its home
    // would register it again.
    device.openSetUp();
    await api.confirmDevice(home.id, id);
    const link = device.connect();
    await greet(link, { random: cryptoRandom, settings: runtimeSettings().setup });
    expect(device.advertising).toBe(false);
    clock.pass(LONGEST);
    expect([device.bound, device.open]).toEqual([true, true]);
    await link.close();
  });

  test('removed by its home while held, it is held no more, set-up opens by itself, and it keeps asking', async () => {
    const { device, api, home, id, clock } = await held();
    clock.pass(LONGEST);
    expect([device.held, device.open]).toEqual([true, false]);
    await api.removeDevice(home.id, id);
    clock.pass(LONGEST);
    expect([device.held, device.bound, device.open, device.connecting, clock.pending]).toEqual([
      false,
      false,
      true,
      false,
      1,
    ]);
  });

  test('set up again by its own home while held, it is bound at the request that it was to make, and asks no more', async () => {
    const made = await held();
    const { device, clock } = made;
    // Its owner opens set-up on it: on the network that Minh's set-up gave it, it is added at once.
    device.openSetUp();
    const waits = clock.waits.length;
    const { flow } = made.start();
    expect(await scan(flow, device)).toMatchObject({ step: 'added' });
    // Its registration waits for the request in its band; set-up over, it says that it connects.
    expect(clock.waits.slice(waits)).toEqual([BIND]);
    expect([device.bound, device.held, device.open, device.connecting]).toEqual([
      false,
      true,
      false,
      true,
    ]);
    clock.pass(LONGEST);
    expect([device.bound, device.held, device.connecting, clock.pending]).toEqual([
      true,
      false,
      false,
      0,
    ]);
  });

  test('refused for its software as its home confirms it, it is bound, and updates itself', async () => {
    // The cloud requires a release that the device has not installed yet.
    const { device, api, home, id, clock } = await held(true, (made) =>
      made.device.requireUpdate(NOTES),
    );
    await api.confirmDevice(home.id, id);
    clock.pass(LONGEST);
    expect([device.bound, device.held, device.open]).toEqual([true, false, false]);
    clock.pass(5 * STEP);
    expect(device.updater?.connected).toBe(true);
  });

  test('a session that it ended changes nothing: a late bye from its cloud, or a hello of its own', async () => {
    let ended: SimulatedDevice['updater'] = null;
    const { device, api, home, id, clock } = await held(true, (made) => {
      ended = made.device.updater;
    });
    const old = ended as SimulatedDevice['updater'];
    if (old === null) throw new Error('no updates');
    old.bye('revoked');
    expect([device.held, device.open]).toEqual([true, false]);
    await api.confirmDevice(home.id, id);
    // Its home has confirmed another registration than the one that the old session names.
    const waits = clock.waits.length;
    expect(old.connect()).toBe('authorization_pending');
    expect([device.held, clock.waits.length]).toEqual([true, waits]);
    clock.pass(LONGEST);
    expect([device.bound, device.held]).toEqual([true, false]);
  });
});

describe('a device that updates itself keeps what it has from one session to the next', () => {
  test('removed by its home during its session: set-up opens by itself, its updates stay out of session, and a request that finds it unknown leaves set-up and its choices as they are', async () => {
    const made = await added({}, true);
    const { device, api, home, id, clock } = made;
    const version = install(made);
    const updater = device.updater;
    if (updater === null) throw new Error('no updates');
    await api.removeDevice(home.id, id);
    expect([device.bound, device.held, device.open, device.updater?.connected]).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect(device.info()).toMatchObject({ device: { software: version } });
    // It keeps asking its server, which knows it no more; set-up closed on it stays closed, and a
    // choice made on it since stays, as the robot's updates forget on a change of its binding
    // alone (ai-robot modules/updates.py, _on_binding).
    expect(clock.pending).toBe(1);
    device.closeSetUp();
    updater.automatic = false;
    clock.pass(LONGEST);
    expect([device.bound, device.open, device.connecting, clock.pending]).toEqual([
      false,
      false,
      false,
      1,
    ]);
    expect(updater.automatic).toBe(false);
  });

  test('removed, then set up again by its home: what it keeps whatever its server says stays, and its owner choices and its Drop In setting start again', async () => {
    const made = await added({}, true);
    const { device, api, home, id, clock } = made;
    const before = device.updater;
    if (before === null) throw new Error('no updates');
    before.setPrivacy(false);
    before.setCharging(false);
    before.setMuted(true);
    before.channel = 'beta';
    before.automatic = false;
    before.dropIn = true;
    await api.removeDevice(home.id, id);
    const { flow } = made.start();
    expect(await scan(flow, device)).toMatchObject({ step: 'added' });
    clock.pass(LONGEST);
    const after = device.updater;
    expect(after).toBe(before);
    expect([after?.privacy, after?.charging, after?.muted]).toEqual([false, false, true]);
    expect([after?.channel, after?.automatic, after?.dropIn]).toEqual(['stable', true, false]);
  });

  test("removed by its home during an install, it goes on with it, and connects again as it restarts, forgetting its owner's choices (ai-robot modules/updates.py, _forget)", async () => {
    const made = await added({}, true);
    const { device, api, home, id, clock, draws } = made;
    const updater = device.updater;
    if (updater === null) throw new Error('no updates');
    updater.dropIn = true;
    const version = device.publishUpdate(NOTES);
    clock.pass(STEP);
    expect(updater.report().install).toEqual({ version, state: 'downloading', progress: 50 });
    // As set-up opens by itself, the device draws the code that it shows, then its next attempt,
    // at nearly its longest: it restarts before it.
    draws.queued.push(HALF, ALL);
    await api.removeDevice(home.id, id);
    expect(device.updater).toBe(updater);
    expect([device.bound, device.open, updater.connected, updater.dropIn]).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(updater.report().install).toEqual({ version, state: 'downloading', progress: 50 });
    // Its home sets it up again; restarted into the release, it is bound with its new registration.
    const { flow } = made.start();
    expect(await scan(flow, device)).toMatchObject({ step: 'added' });
    clock.pass(3 * STEP);
    expect([device.bound, device.held, updater.connected]).toEqual([false, false, false]);
    clock.pass(STEP);
    expect([device.bound, updater.connected, updater.software]).toEqual([true, true, version]);
    expect((await api.devices(home.id)).devices[0]).toMatchObject({
      software: version,
      connected: true,
    });
  });

  test('given another network by its home, it connects again as set-up finishes, keeping its choices, its Drop In setting and its installs', async () => {
    const made = await added({}, true);
    const { device, api, home } = made;
    const version = install(made);
    const updater = device.updater;
    if (updater === null) throw new Error('no updates');
    updater.channel = 'beta';
    updater.automatic = false;
    updater.dropIn = true;
    updater.setPrivacy(false);
    device.openSetUp();
    const { flow } = made.start();
    const networks = await scan(flow, device);
    await flow.choose(listed(networks, 'Nhà Linh'));
    await flow.password(listed(networks, 'Nhà Linh'), 'mật khẩu nhà');
    expect(flow.current()).toMatchObject({ step: 'moved' });
    expect(device.updater).toBe(updater);
    expect([updater.connected, updater.software, updater.channel, updater.automatic]).toEqual([
      true,
      version,
      'beta',
      false,
    ]);
    expect([updater.dropIn, updater.privacy]).toEqual([true, false]);
    // Its new hello says that set-up is closed.
    expect((await api.devices(home.id)).devices[0]).toMatchObject({ setup: { open: false } });
  });

  test('held, its updates open no session; confirmed, they do again', async () => {
    const { device, api, home, id, clock, version } = await held(true);
    expect([device.updater?.connected, device.updater?.software]).toEqual([false, version]);
    await api.confirmDevice(home.id, id);
    clock.pass(LONGEST);
    expect([device.updater?.connected, device.updater?.software]).toEqual([true, version]);
    expect((await api.devices(home.id)).devices[0]).toMatchObject({
      software: version,
      connected: true,
    });
  });
});

describe("the studio's face of a device (ADR-0003)", () => {
  afterEach(() => jest.restoreAllMocks());

  test('held, it says that it connects, then that it waits for its home; losing what it keeps, confirmed, it opens set-up again', async () => {
    const made = await held();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const press = async (style: AlertButton['style']) => {
      const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
      await act(async () => buttons.find((button) => button.style === style)?.onPress?.());
    };
    await renderScreen(
      <RadioProvider radio={made.radio}>
        <SimulatedDevicesScreen />
      </RadioProvider>,
    );
    expect(screen.getByText('Connecting')).toBeOnTheScreen();
    await act(async () => made.clock.pass(BIND));
    expect(screen.getByText('Waiting for its home to confirm it')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Lose what it keeps' }));
    // The phone's dialog says what goes; cancelled, it keeps all.
    expect(alert.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      expect.stringContaining('Lose what device'),
      'It forgets its home, its Wi-Fi networks and its settings, and waits to be set up again.',
    ]);
    await press('cancel');
    expect([made.device.held, made.device.open]).toEqual([true, false]);
    await fireEvent.press(screen.getByRole('button', { name: 'Lose what it keeps' }));
    await press('destructive');
    expect(await screen.findByText('In set-up')).toBeOnTheScreen();
    // It asks its server no more.
    expect([made.device.held, made.clock.pending]).toEqual([false, 0]);
  });

  test('a hold that it learns once its set-up is closed and it no longer says that it connects changes what it says', async () => {
    const made = await taken();
    const { device, clock, line } = made;
    // Its owner closes set-up after Minh's registration, and its server is out of its reach.
    device.closeSetUp();
    line.up = false;
    await renderScreen(
      <RadioProvider radio={made.radio}>
        <SimulatedDevicesScreen />
      </RadioProvider>,
    );
    expect(screen.getByText('Connecting')).toBeOnTheScreen();
    await act(async () => clock.pass(BIND));
    expect(screen.getByText('Set-up closed')).toBeOnTheScreen();
    line.up = true;
    await act(async () => clock.pass(LONGEST));
    expect(screen.getByText('Waiting for its home to confirm it')).toBeOnTheScreen();
  });
});
