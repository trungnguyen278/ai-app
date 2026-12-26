// SPDX-License-Identifier: MIT
// The studio's simulated devices on the cloud link 3.17 (Held for its home): each request for a
// token names the registration that the device signed last, and it asks as it signs one; held by
// its home, it asks again in its band, until its home confirms it or removes it. And the studio's
// way to have a device lose what it keeps (ai-platform ADR-0032, Context), after which a set-up
// from outside its home leaves it held.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { cryptoRandom } from '@/src/shared/bytes';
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

/** The devices' reconnect_max, in seconds: one held asks again within it. */
const LONGEST = 10;
/** The seconds of each step of an install. */
const STEP = 2;
const NOTES = 'https://github.com/trungnguyen278/ai-robot/releases/tag/v0.1.0';
const { server: SERVER } = runtimeSettings().cloud.simulated;

/** Randomness, but for the draws of four bytes that a test queues: a fraction of the band in
 * which a device held asks again. */
function steered() {
  const queued: Uint8Array[] = [];
  const random = (count: number) =>
    (count === 4 ? queued.shift() : undefined) ?? cryptoRandom(count);
  return { random, queued };
}

/** Linh's device, added to her home over the open network, with the test's clock, randomness and
 * line to its server, and updates, with `updates`; and Minh, signed in, with a home of his own. */
async function added(options: SimulatedDeviceOptions = {}, updates = false) {
  const clock = new Clock();
  const draws = steered();
  const line: { up: boolean; cloud?: DeviceServer } = { up: true };
  const made = await world({
    devices: [
      {
        joined: 'Quán cà phê',
        reach: (server) => (line.up && server === SERVER ? line.cloud : undefined),
        reconnect_max: LONGEST,
        schedule: clock.schedule,
        random: draws.random,
        ...(updates ? { updates: { step: STEP, schedule: clock.schedule } } : {}),
        ...options,
      },
    ],
  });
  line.cloud = made.cloud;
  const [device] = made.devices;
  const { flow } = made.start();
  await scan(flow, device);
  expect(flow.current()).toMatchObject({ step: 'added' });
  const minh = await signedIn('Minh', made.cloud);
  const minhs = await minh.api.createHome({ ...HOME, name: 'Nhà Minh' });
  return { ...made, device, id: device.id.toLowerCase(), clock, draws, line, minh, minhs };
}

/** The studio publishes a release, which the device installs by itself: its version. */
function install({ device, clock }: { device: SimulatedDevice; clock: Clock }): string {
  const version = device.publishUpdate(NOTES);
  if (version === undefined) throw new Error('no release published');
  clock.pass(5 * STEP);
  expect(device.info()).toMatchObject({ device: { software: version } });
  return version;
}

/** Linh's device, which lost what it kept, set up from Minh's home: taken, and held by hers.
 * With `updates`, it installed a release before, whose version this gives; `before` runs as it
 * loses what it kept. */
async function held(updates = false, before?: (made: Awaited<ReturnType<typeof added>>) => void) {
  const made = await added({}, updates);
  const version = updates ? install(made) : undefined;
  before?.(made);
  made.device.loseData();
  const { flow } = made.start({ api: made.minh.api, home: made.minhs });
  const networks = await scan(flow, made.device);
  await flow.choose(listed(networks, 'Quán cà phê'));
  expect(flow.current()).toMatchObject({ step: 'failed', failure: 'taken' });
  return { ...made, version };
}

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

  test('set up again by its own home, it is held from its registration until the app relays it, then bound', async () => {
    const made = await added();
    const { device, api, home, clock } = made;
    device.loseData();
    const { flow } = made.start();
    const networks = await scan(flow, device);
    expect(listed(networks, 'Quán cà phê')).toMatchObject({ saved: false });
    await flow.choose(listed(networks, 'Quán cà phê'));
    expect(flow.current()).toMatchObject({ step: 'added', added: false });
    expect([device.bound, device.held, device.open]).toEqual([true, false, false]);
    // Held as it signed its registration, it was to ask again; bound, it asks no more.
    expect([clock.waits.length, clock.pending]).toEqual([1, 0]);
    const [shown] = (await api.devices(home.id)).devices;
    expect(shown.connected).toBe(true);
    expect('held' in shown).toBe(false);
  });

  test("out of its server's reach, a device not held asks no more by itself", async () => {
    const made = await added();
    const { device, clock, line } = made;
    device.loseData();
    line.up = false;
    const { flow } = made.start();
    await flow.choose(listed(await scan(flow, device), 'Quán cà phê'));
    expect([device.bound, device.held, clock.pending]).toEqual([false, false, 0]);
  });
});

describe('set up from outside its home, it is held (the cloud link 3.17, Held for its home)', () => {
  test('taken, it is held by its home, which sees it held, and it asks again in its band', async () => {
    const { device, api, home, clock } = await held();
    expect([device.bound, device.held, device.open]).toEqual([false, true, true]);
    // The session ended with the failure.
    expect(device.advertising).toBe(true);
    expect((await api.devices(home.id)).devices[0]).toMatchObject({
      held: true,
      connected: false,
    });
    expect(clock.pending).toBe(1);
    expect(clock.waits[0]).toBeGreaterThanOrEqual(LONGEST / 2);
    expect(clock.waits[0]).toBeLessThan(LONGEST);
  });

  test('each wait is drawn anew, from half of reconnect_max up to all of it', async () => {
    const { clock, draws } = await held();
    draws.queued.push(new Uint8Array(4));
    clock.pass(clock.waits[0]);
    expect(clock.waits[1]).toBe(LONGEST / 2);
    draws.queued.push(Uint8Array.of(0xff, 0xff, 0xff, 0xff));
    clock.pass(LONGEST / 2);
    expect(clock.waits[2]).toBeLessThan(LONGEST);
    expect(clock.waits[2]).toBeGreaterThan(LONGEST - 1e-6);
    expect(clock.pending).toBe(1);
  });

  test("out of its server's reach, it keeps asking in its band", async () => {
    const { device, api, home, id, clock, line } = await held();
    line.up = false;
    clock.pass(LONGEST);
    expect([device.held, clock.pending]).toEqual([true, 1]);
    line.up = true;
    await api.confirmDevice(home.id, id);
    clock.pass(LONGEST);
    expect([device.bound, clock.pending]).toEqual([true, 0]);
  });

  test('confirmed by its home, it is bound at its next request, and set-up closes', async () => {
    const { device, api, home, id, clock } = await held();
    await api.confirmDevice(home.id, id);
    expect([device.bound, device.open]).toEqual([false, true]);
    clock.pass(LONGEST);
    expect([device.bound, device.held, device.open, clock.pending]).toEqual([
      true,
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
    await api.confirmDevice(home.id, id);
    // An app greets it, and goes no further: a set-up of its home would register it again.
    const link = device.connect();
    await greet(link, { random: cryptoRandom, settings: runtimeSettings().setup });
    expect(device.advertising).toBe(false);
    clock.pass(LONGEST);
    expect([device.bound, device.open]).toEqual([true, true]);
    await link.close();
  });

  test('removed by its home while held, it is held no more, and set-up opens by itself', async () => {
    const { device, api, home, id, clock } = await held();
    // Set-up closed on the device, a request that finds it held leaves it closed.
    device.closeSetUp();
    clock.pass(LONGEST);
    expect([device.held, device.open, clock.pending]).toEqual([true, false, 1]);
    await api.removeDevice(home.id, id);
    clock.pass(LONGEST);
    expect([device.held, device.bound, device.open, clock.pending]).toEqual([
      false,
      false,
      true,
      0,
    ]);
  });

  test('set up again by its own home while held, it is bound, and asks no more', async () => {
    const made = await held();
    const { device, clock } = made;
    // On the network that Minh's set-up gave it, it is added at once.
    const { flow } = made.start();
    expect(await scan(flow, device)).toMatchObject({ step: 'added' });
    expect([device.bound, device.held, device.open, clock.pending]).toEqual([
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
    expect([device.held, device.open]).toEqual([true, true]);
    await api.confirmDevice(home.id, id);
    // Its home has confirmed another registration than the one that the old session names.
    const waits = clock.waits.length;
    expect(old.connect()).toBe('authorization_pending');
    expect([device.held, clock.waits.length]).toEqual([true, waits]);
    clock.pass(LONGEST);
    expect([device.bound, device.held]).toEqual([true, false]);
  });
});

describe('a device that updates itself keeps the software that it installed', () => {
  test('removed by its home during its session: set-up opens by itself, its updates end', async () => {
    const made = await added({}, true);
    const { device, api, home, id } = made;
    const version = install(made);
    await api.removeDevice(home.id, id);
    expect([device.bound, device.held, device.open, device.updater]).toEqual([
      false,
      false,
      true,
      null,
    ]);
    expect(device.info()).toMatchObject({ device: { software: version } });
  });

  test('given another network by its home', async () => {
    const made = await added({}, true);
    const { device } = made;
    const version = install(made);
    device.openSetUp();
    const { flow } = made.start();
    const networks = await scan(flow, device);
    await flow.choose(listed(networks, 'Nhà Linh'));
    await flow.password(listed(networks, 'Nhà Linh'), 'mật khẩu nhà');
    expect(flow.current()).toMatchObject({ step: 'moved' });
    expect(device.updater?.software).toBe(version);
  });

  test('held, it has no updates; confirmed, it updates itself again', async () => {
    const { device, api, home, id, clock, version } = await held(true);
    expect(device.updater).toBeNull();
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

  test('held, once set-up is closed, it says that it waits for its home; losing what it keeps, confirmed, it opens set-up again', async () => {
    const made = await held();
    made.device.closeSetUp();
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
});
