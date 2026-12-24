// SPDX-License-Identifier: MIT
// A device's updates on its page, on the simulated cloud, which relays each request to the
// device's side of its session (the app API, Updating a device): what the page says of each
// state, what it offers whom, the requests it sends, and what it says when the device refuses.
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, Linking, type AlertButton } from 'react-native';

import { DeviceScreen, HomeDevices } from '@/src/devices';
import { HomeScreen } from '@/src/homes';
import { HOMES } from '@/src/homes/domain/keys';
import {
  Unreachable,
  type CloudRequest,
  type CloudResponse,
  type DeviceHello,
  type Transport,
  type UpdateAnswer,
  type UpdateRequest,
} from '@/src/shared/cloud';
import { devicesOf } from '@/src/devices/domain/keys';
import { problem } from '@/src/shared/cloud/adapters/simulated/wire';
import { runtimeSettings } from '@/src/shared/config';
import { newQueryClient } from '@/src/shared/queries';

import { Account, signedIn, simulatedCloud } from '../account/render';
import { goOffline, goOnline, renderScreen } from '../render';
import { ROLE_REFUSED, roleRequired } from '../shared/cloud/failing';
import { HELLO, Robot } from '../shared/cloud/robot';
import { NOTES, Session, stable, UPDATE, UPDATING } from '../shared/cloud/updating';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
const UNMARKED = { normalizer: (text: string) => text.replace(/[\u2066-\u2069]/g, '') };
const INSTALL = { name: 'Install now' };
const CANCEL = { name: 'Cancel the update' };
const STOPPED = 'The install has started, and cannot be stopped.';
const CHECKING = 'Bi is checking its new channel for updates.';
/** The time between reads of a device that the page follows, in milliseconds. */
const POLL = runtimeSettings().devices.update_poll * 1000;
/** A test's time that waits for a few reads on real timers: Jest's default, and three. */
const POLLING = 5000 + 3 * POLL;

/** The button that installs `version`, which the label isolates. */
function installing(version: string) {
  return { name: new RegExp(`^Install \u2068?${version.replaceAll('.', '\\.')}\u2069?$`) };
}

/** An answer of the device that waits until the test gives it. */
function held() {
  let give: ((answer: UpdateAnswer) => void) | undefined;
  return {
    reply: () =>
      new Promise<UpdateAnswer>((resolve) => {
        give = resolve;
      }),
    answer: (answer: UpdateAnswer) => give?.(answer),
  };
}

/** The device's report, as its answer to a request carries it. */
function answering(update: object): (request: UpdateRequest) => Promise<UpdateAnswer> {
  return async () => ({ update: { ...UPDATE, ...update } });
}

/**
 * Linh's home, with Minh a member, and her robot Bi, online with `hello`, whose side of its
 * session is `session`. Linh's page reaches the cloud through `transport`, if given.
 */
async function withBi(hello: DeviceHello = UPDATING, connected = true) {
  const linh = await signedIn('Linh', simulatedCloud());
  const home = await linh.api.createHome(HOME);
  const minh = await signedIn('Minh', linh.cloud);
  const { code } = await linh.api.createInvitation(home.id);
  await minh.api.acceptInvitation(code);
  const robot = new Robot('4a4ce4bd-2853-43d8-98dc-3dc06daec6e5');
  const { challenge, server } = await linh.api.createDeviceChallenge(home.id);
  const registration = robot.register(challenge, server);
  const { device } = await linh.api.registerDevice(home.id, { registration, name: 'Bi' });
  const session = new Session();
  linh.cloud.publishChannel(stable({ version: '0.8.0', notes: NOTES }));
  linh.cloud.connectDevice(robot.key, hello, session);
  if (!connected) linh.cloud.disconnectDevice(robot.key);
  const report = (update: object) => linh.cloud.reportUpdate(robot.key, { ...UPDATE, ...update });
  return { cloud: linh.cloud, home, device, robot, session, report, linh, minh };
}

type Bi = Awaited<ReturnType<typeof withBi>>;

async function look(bi: Bi, who: 'linh' | 'minh' = 'linh', transport?: Transport) {
  await renderScreen(
    <Account transport={transport ?? bi.cloud} secrets={bi[who].secrets}>
      <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />
    </Account>,
  );
  await screen.findByRole('header', { name: 'About this device' });
}

function dialogs() {
  return jest.spyOn(Alert, 'alert').mockImplementation(() => {});
}

function agree(alert: ReturnType<typeof dialogs>) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  buttons.find((button) => button.style === undefined)?.onPress?.();
}

/** A while on real timers, for what should not happen. */
function pause(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Linh's way to the cloud, which counts the reads of her page once the cloud has answered them,
 * and answers a request with `instead` when that gives an answer.
 */
function counting(bi: Bi, instead?: (request: CloudRequest) => CloudResponse | undefined) {
  const reads = { count: 0 };
  const transport: Transport = {
    send: async (request: CloudRequest): Promise<CloudResponse> => {
      const response = await (instead?.(request) ?? bi.cloud.send(request));
      if (request.method === 'GET') reads.count += 1;
      return response;
    },
  };
  return { reads, transport };
}

/** The cloud's answer when the device did not answer in time. */
const GATEWAY: CloudResponse = { status: 504, headers: {}, body: new Uint8Array() };
const TIMEOUT = 'Bi did not answer in time. The page shows what it reports now.';
/** What the page says when something else came instead of the device's answer. */
const LOST = 'The answer from Bi did not come through. The page shows what it reports now.';
/** What the page says of a failure that it has no words of its own for. */
const FAILED = 'That did not work. Try again.';

/**
 * Linh's way to the cloud, which counts her page's reads, and on which her update requests get
 * no answer in time while `late.on` says so.
 */
function timingOut(bi: Bi) {
  const late = { on: true };
  const counted = counting(bi, (request) =>
    late.on && request.method === 'POST' && request.target.includes(':') ? GATEWAY : undefined,
  );
  return { late, ...counted };
}

/**
 * Linh's way to the cloud, which counts her page's reads, and on which the cloud's answer to a
 * channel change that it relayed to the device is lost: `lost` comes instead, a `5xx`, or no
 * answer at all.
 */
function losing(bi: Bi, lost: number | 'none') {
  const reads = { count: 0 };
  const transport: Transport = {
    send: async (request: CloudRequest): Promise<CloudResponse> => {
      const response = await bi.cloud.send(request);
      if (request.method === 'GET') reads.count += 1;
      if (request.method !== 'POST' || !request.target.endsWith(':configureUpdates')) {
        return response;
      }
      if (lost === 'none') throw new Unreachable('timeout');
      return { status: lost, headers: {}, body: new Uint8Array() };
    },
  };
  return { reads, transport };
}

/** The cloud's answer when it cannot serve. */
const UNSERVED: CloudResponse = { status: 503, headers: {}, body: new Uint8Array() };
const OUTDATED = 'This page may be out of date.';
const CANNOT_SERVE = 'The cloud cannot serve just now. Try again later.';
const REFRESH = { name: 'Refresh' };
const MISSING = 'This device is no longer in the home.';
/**
 * Fake time in which a read and its retries all fail: TanStack Query waits a second before the
 * first retry, and twice as long before each next (its `defaultRetryDelay`).
 */
const RETRIED = 1000 * 2 ** runtimeSettings().queries.retries;

/**
 * Linh's way to the cloud, which counts her page's reads, those of the devices apart, and cannot
 * serve its reads of the devices while `down.on` says so.
 */
function failing(bi: Bi) {
  const down = { on: false };
  const devices = { count: 0 };
  const counted = counting(bi, (request) => {
    if (request.method !== 'GET' || !request.target.includes('/devices')) return undefined;
    devices.count += 1;
    return down.on ? UNSERVED : undefined;
  });
  return { down, devices, ...counted };
}

/**
 * `ms` of fake time, in small steps: TanStack Query tells the page of a read in a timer of its
 * own, which a single long step would pass over before the read has landed.
 */
async function advance(ms: number) {
  for (let done = 0; done < ms; done += 100) {
    await act(async () => {
      jest.advanceTimersByTime(Math.min(100, ms - done));
    });
  }
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('what the page says', () => {
  test('a device that does not update itself shows no updates', async () => {
    const { update: _, ...hello } = UPDATING;
    await look(await withBi(hello));
    expect(screen.queryByTestId('updates')).toBeNull();
    expect(screen.queryByTestId('update-required')).toBeNull();
  });

  test('up to date, with its automatic updates on and its channel', async () => {
    await look(await withBi({ ...UPDATING, software: '0.8.0' }));
    expect(screen.getByText('Bi is up to date.', UNMARKED)).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Stable/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Beta/ })).not.toBeChecked();
    expect(screen.queryByRole('button', INSTALL)).toBeNull();
  });

  test('a version available, with its release notes, opened in the browser', async () => {
    const opened = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await look(await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } }));
    expect(screen.getByText('Version 0.8.0 is available.', UNMARKED)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Release notes' }));
    expect(opened).toHaveBeenCalledWith(NOTES);
    expect(screen.getByRole('button', INSTALL)).toBeOnTheScreen();
    expect(screen.getByText(/Once the install starts, it cannot be stopped\./)).toBeOnTheScreen();
  });

  test('an install under way: how far, that it cannot be stopped, and no button', async () => {
    const install = { version: '0.8.0', state: 'installing', progress: 42 };
    await look(await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0', install } }));
    expect(screen.getByText('Installing 0.8.0', UNMARKED)).toBeOnTheScreen();
    expect(screen.getByRole('progressbar', { name: /Installing/ })).toHaveAccessibilityValue({
      now: 42,
    });
    expect(screen.getByText(STOPPED)).toBeOnTheScreen();
    // The bar says how far: no dots beside it.
    expect(screen.getAllByRole('progressbar', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.queryByRole('button', INSTALL)).toBeNull();
    expect(screen.queryByRole('button', installing('0.8.0'))).toBeNull();
    expect(screen.queryByRole('button', CANCEL)).toBeNull();
  });

  test.each([
    [{ state: 'downloading' }, 'Downloading 0.8.0'],
    [{ state: 'restarting' }, 'Restarting with 0.8.0'],
    [{ state: 'flashing' }, 'Updating to 0.8.0'],
    [
      { state: 'waiting', waiting_for: 'idle' },
      '0.8.0 will install once Bi has finished what it is doing.',
    ],
    [{ state: 'waiting', waiting_for: 'charger' }, '0.8.0 will install once Bi is on its charger.'],
    [{ state: 'waiting', waiting_for: 'dusk' }, '0.8.0 is waiting to install.'],
    [{ state: 'failed', error: 'download_failed' }, 'It could not be downloaded.'],
    [{ state: 'failed', error: 'invalid_update' }, "It did not pass the device's checks."],
    [{ state: 'failed', error: 'install_failed' }, 'The install failed.'],
    [{ state: 'failed', error: 'rolled_back' }, 'Bi went back to the version it had.'],
    [{ state: 'failed', error: 'melted' }, 'Something went wrong.'],
  ])('an install %j says %s', async (install, said) => {
    await look(
      await withBi({
        ...UPDATING,
        update: { ...UPDATE, install: { version: '0.8.0', ...install } },
      }),
    );
    expect(screen.getByText(said, UNMARKED)).toBeOnTheScreen();
    // How it goes is said as it moves on.
    expect(screen.getByRole('status', { name: /0\.8\.0/ })).toBeOnTheScreen();
    const moving = !['waiting', 'failed'].includes(install.state);
    expect(screen.queryByText(STOPPED) !== null).toBe(moving);
    expect(screen.queryByText('Bi is up to date.', UNMARKED)).toBeNull();
    // Under way, with no word on how far: dots for the eyes, and no bar.
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryAllByRole('progressbar', { includeHiddenElements: true })).toHaveLength(
      moving ? 1 : 0,
    );
  });

  test('an update that the cloud requires: first, with what to do, how it goes, and no controls', async () => {
    const install = { version: '0.8.0', state: 'waiting', waiting_for: 'charger' };
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0', install } });
    bi.cloud.setLowest('robot', 'concept-v0', '0.7.0');
    await look(bi);
    expect(screen.getByText('Bi needs an update.', UNMARKED)).toBeOnTheScreen();
    expect(screen.getByText(/idle on its charger: leave it there\./)).toBeOnTheScreen();
    expect(
      screen.getByText('0.8.0 will install once Bi is on its charger.', UNMARKED),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', CANCEL)).toBeNull();
    expect(screen.queryByRole('button', installing('0.8.0'))).toBeNull();
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeDisabled();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  test.each([
    ['3.9, its automatic updates off', '3.9', false, /idle on its charger: leave it there\./, 1],
    ['3.8, its automatic updates on', '3.8', true, /idle on its charger: leave it there\./, 0],
    ['3.8, its automatic updates off', '3.8', false, /once someone asks for it on the device/, 0],
  ])(
    'a required update on the cloud link %s: how it installs',
    async (_, link, automatic, said, eitherWay) => {
      const bi = await withBi({ ...UPDATING, link, update: { ...UPDATE, automatic } });
      bi.cloud.setLowest('robot', 'concept-v0', '0.7.0');
      await look(bi);
      expect(screen.getByText(said)).toBeOnTheScreen();
      expect(screen.queryAllByText(/installs either way/)).toHaveLength(eitherWay);
    },
  );

  test('a required update of a device that does not update itself: another way', async () => {
    const bi = await withBi(HELLO);
    bi.cloud.setLowest('robot', 'concept-v0', '0.7.0');
    await look(bi);
    expect(screen.getByText('Bi needs an update.', UNMARKED)).toBeOnTheScreen();
    expect(screen.getByText(/has to be updated another way, as its maker/)).toBeOnTheScreen();
  });

  test.each([
    ['downloading', { version: '0.8.0', state: 'downloading' }, 'Updating', 'Online'],
    [
      'waiting',
      { version: '0.8.0', state: 'waiting', waiting_for: 'charger' },
      'Online',
      'Updating',
    ],
  ])(
    "the home's list says whether a device updates: an install %s",
    async (_, install, says, not) => {
      const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0', install } });
      await renderScreen(
        <Account transport={bi.cloud} secrets={bi.linh.secrets}>
          <HomeScreen homeId={bi.home.id} devices={(home) => <HomeDevices home={home} />} />
        </Account>,
      );
      expect(await screen.findByText(says)).toBeOnTheScreen();
      expect(screen.queryByText(not)).toBeNull();
    },
  );

  test("the home's list says which device needs an update", async () => {
    const bi = await withBi();
    bi.cloud.setLowest('robot', 'concept-v0', '0.7.0');
    await renderScreen(
      <Account transport={bi.cloud} secrets={bi.linh.secrets}>
        <HomeScreen homeId={bi.home.id} devices={(home) => <HomeDevices home={home} />} />
      </Account>,
    );
    expect(await screen.findByText('Needs an update')).toBeOnTheScreen();
  });
});

describe('what the page offers', () => {
  // Since the app API 1.18 the members manage the devices, as the owner (ai-platform ADR-0028).
  test('a member is offered what the owner is', async () => {
    const install = { version: '0.8.0', state: 'waiting', waiting_for: 'idle' };
    await look(
      await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.9.0', install } }),
      'minh',
    );
    expect(screen.getByText('Version 0.9.0 is available.', UNMARKED)).toBeOnTheScreen();
    expect(screen.getByRole('button', installing('0.9.0'))).toBeOnTheScreen();
    expect(screen.getByRole('button', CANCEL)).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeEnabled();
  });

  test('a member offline is told when the device takes requests', async () => {
    await look(
      await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } }, false),
      'minh',
    );
    expect(screen.queryByRole('button', INSTALL)).toBeNull();
    expect(screen.getByText('Its updates can be changed while it is online.')).toBeOnTheScreen();
  });

  test('a device of the cloud link 3.8 takes no request: nothing is offered', async () => {
    await look(
      await withBi({ ...UPDATING, link: '3.8', update: { ...UPDATE, available: '0.8.0' } }),
    );
    expect(screen.getByText('Version 0.8.0 is available.', UNMARKED)).toBeOnTheScreen();
    expect(screen.queryByRole('button', INSTALL)).toBeNull();
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeDisabled();
    expect(screen.queryByText('Its updates can be changed while it is online.')).toBeNull();
  });

  test('a device offline: nothing is offered, and the page says when it will be', async () => {
    await look(await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } }, false));
    expect(screen.queryByRole('button', INSTALL)).toBeNull();
    expect(screen.getByText('Its updates can be changed while it is online.')).toBeOnTheScreen();
  });

  test('a device of the cloud link 3.8 offline: nothing would be offered online either', async () => {
    await look(await withBi({ ...UPDATING, link: '3.8' }, false));
    expect(screen.getByTestId('updates')).toBeOnTheScreen();
    expect(screen.queryByText('Its updates can be changed while it is online.')).toBeNull();
  });

  test('a device of one channel shows it, with no choice', async () => {
    await look(await withBi({ ...UPDATING, update: { ...UPDATE, channels: ['stable'] } }));
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText('Stable')).toBeOnTheScreen();
  });
});

describe('the requests', () => {
  test('install, then cancel while it waits', async () => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    const waiting = { version: '0.8.0', state: 'waiting', waiting_for: 'idle' };
    bi.session.reply = answering({ available: '0.8.0', install: waiting });
    await look(bi);
    await fireEvent.press(screen.getByRole('button', INSTALL));
    expect(
      await screen.findByText(
        '0.8.0 will install once Bi has finished what it is doing.',
        UNMARKED,
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', INSTALL)).toBeNull();
    bi.session.reply = answering({ available: '0.8.0' });
    await fireEvent.press(screen.getByRole('button', CANCEL));
    expect(await screen.findByRole('button', INSTALL)).toBeOnTheScreen();
    expect(bi.session.asked).toEqual([
      { type: 'update.install', version: '0.8.0' },
      { type: 'update.cancel', version: '0.8.0' },
    ]);
  });

  test('offline, every request is faint: automatic updates, the channels, and Install now', async () => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    await look(bi);
    const requests = () => [
      screen.getByRole('switch', { name: 'Automatic updates' }),
      screen.getByRole('radio', { name: /^Beta/ }),
      screen.getByRole('button', INSTALL),
    ];
    await goOffline();
    for (const request of requests()) expect(request).toBeDisabled();
    await goOnline();
    await waitFor(() => {
      for (const request of requests()) expect(request).toBeEnabled();
    });
  });

  test('offline, Cancel and a failed install’s Try again are faint', async () => {
    const waiting = { version: '0.8.0', state: 'waiting', waiting_for: 'idle' };
    const failed = { version: '0.8.0', state: 'failed', error: 'rolled_back' };
    for (const [install, button] of [
      [waiting, CANCEL],
      [failed, { name: 'Try again' }],
    ] as const) {
      const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0', install } });
      await look(bi);
      await goOffline();
      expect(screen.getByRole('button', button)).toBeDisabled();
      await goOnline();
      await waitFor(() => expect(screen.getByRole('button', button)).toBeEnabled());
      await screen.unmount();
    }
  });

  test('a failed install is tried again; another version waiting is replaced', async () => {
    const failed = { version: '0.8.0', state: 'failed', error: 'rolled_back' };
    const bi = await withBi({
      ...UPDATING,
      update: { ...UPDATE, available: '0.8.0', install: failed },
    });
    // Meanwhile, its channel offers a newer version, which its answer reports.
    const waiting = { version: '0.8.0', state: 'waiting', waiting_for: 'idle' };
    bi.session.reply = answering({ available: '0.9.0', install: waiting });
    await look(bi);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await fireEvent.press(await screen.findByRole('button', installing('0.9.0')));
    await waitFor(() => expect(bi.session.asked).toHaveLength(2));
    expect(bi.session.asked[1]).toEqual({ type: 'update.install', version: '0.9.0' });
  });

  test('automatic updates off, and the channel: beta after a warning, stable without', async () => {
    const alert = dialogs();
    const bi = await withBi();
    bi.session.reply = answering({ automatic: false });
    await look(bi);
    await fireEvent.press(screen.getByRole('switch', { name: 'Automatic updates' }));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Automatic updates' })).not.toBeChecked(),
    );
    expect(screen.getByText('Bi is up to date.', UNMARKED)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
    expect(alert).toHaveBeenCalledWith(
      expect.stringMatching(/^Join \u2068?Beta\u2069?\?$/),
      expect.stringMatching(/tested less/),
      expect.anything(),
    );
    expect(bi.session.asked).toHaveLength(1);
    bi.session.reply = answering({ automatic: false, channel: 'beta' });
    await act(async () => agree(alert));
    await waitFor(() => expect(screen.getByRole('radio', { name: /^Beta/ })).toBeChecked());
    bi.session.reply = answering({ automatic: false, channel: 'stable' });
    await fireEvent.press(screen.getByRole('radio', { name: /^Stable/ }));
    await waitFor(() => expect(screen.getByRole('radio', { name: /^Stable/ })).toBeChecked());
    expect(alert).toHaveBeenCalledTimes(1);
    expect(bi.session.asked).toEqual([
      { type: 'update.configure', automatic: false },
      { type: 'update.configure', channel: 'beta' },
      { type: 'update.configure', channel: 'stable' },
    ]);
    expect(screen.getByText(/Changing channel never installs an older version/)).toBeOnTheScreen();
  });

  test('while the device is asked, the switch shows the change, busy, then what the device has', async () => {
    const install = { version: '0.8.0', state: 'waiting', waiting_for: 'charger' };
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.9.0', install } });
    const refusal = held();
    bi.session.reply = refusal.reply;
    await look(bi);
    const automatic = () => screen.getByRole('switch', { name: 'Automatic updates' });
    await fireEvent.press(automatic());
    await waitFor(() => expect(automatic()).toBeBusy());
    expect(automatic()).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /^Beta/ })).toBeDisabled();
    expect(screen.getByRole('button', installing('0.9.0'))).toBeDisabled();
    expect(screen.getByRole('button', CANCEL)).toBeDisabled();
    await act(async () => refusal.answer({ error: 'not_supported' }));
    expect(await screen.findByText('Bi does not take this request.', UNMARKED)).toBeOnTheScreen();
    expect(automatic()).toBeChecked();
    expect(automatic()).not.toBeBusy();
    expect(screen.getByRole('button', CANCEL)).toBeEnabled();
  });

  test('while the device is asked, the channel chosen shows, busy, then what the device has', async () => {
    const alert = dialogs();
    const bi = await withBi();
    const refusal = held();
    bi.session.reply = refusal.reply;
    await look(bi);
    const beta = () => screen.getByRole('radio', { name: /^Beta/ });
    await fireEvent.press(beta());
    await act(async () => agree(alert));
    await waitFor(() => expect(beta()).toBeBusy());
    expect(beta()).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeDisabled();
    await act(async () => refusal.answer({ error: 'unknown_channel' }));
    expect(await screen.findByRole('alert')).toBeOnTheScreen();
    expect(beta()).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /^Stable/ })).toBeChecked();
  });

  test(
    'after its channel changes, the page reads the device until it shows what that channel offers',
    async () => {
      const alert = dialogs();
      const bi = await withBi();
      bi.session.reply = answering({ channel: 'beta' });
      const { reads, transport } = counting(bi);
      await look(bi, 'linh', transport);
      const before = reads.count;
      await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
      await act(async () => agree(alert));
      expect(await screen.findByText(CHECKING, UNMARKED)).toBeOnTheScreen();
      expect(screen.queryByText('Bi is up to date.', UNMARKED)).toBeNull();
      // The read after the answer is done: only a read again finds what the device reports next.
      await waitFor(() => expect(reads.count).toBeGreaterThan(before));
      bi.report({ channel: 'beta', available: '0.9.0-beta.1' });
      expect(
        await screen.findByText('Version 0.9.0-beta.1 is available.', UNMARKED, {
          timeout: 2 * POLL,
        }),
      ).toBeOnTheScreen();
    },
    POLLING,
  );

  test('a while after its channel changes, the page stops reading the device', async () => {
    const alert = dialogs();
    const bi = await withBi();
    bi.session.reply = answering({ channel: 'beta' });
    const { reads, transport } = counting(bi);
    const { update_poll, follow_after_request } = runtimeSettings().devices;
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
    await act(async () => agree(alert));
    expect(await screen.findByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime((follow_after_request - update_poll) * 1000);
    });
    expect(screen.getByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(update_poll * 1000);
    });
    expect(await screen.findByText('Bi is up to date.', UNMARKED)).toBeOnTheScreen();
    const after = reads.count;
    await act(async () => {
      jest.advanceTimersByTime(3 * update_poll * 1000);
    });
    expect(reads.count).toBe(after);
  });

  test('another channel change starts the while again, even once it has ended', async () => {
    const alert = dialogs();
    const bi = await withBi();
    bi.session.reply = answering({ channel: 'beta' });
    const { update_poll, follow_after_request } = runtimeSettings().devices;
    const beta = () => screen.getByRole('radio', { name: /^Beta/ });
    const stable = () => screen.getByRole('radio', { name: /^Stable/ });
    jest.useFakeTimers();
    await look(bi);
    await fireEvent.press(beta());
    await act(async () => agree(alert));
    expect(await screen.findByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime((follow_after_request - update_poll) * 1000);
    });
    bi.session.reply = answering({ channel: 'stable' });
    await fireEvent.press(stable());
    await waitFor(() => expect(stable()).toBeChecked());
    await act(async () => {
      jest.advanceTimersByTime((follow_after_request - update_poll) * 1000);
    });
    expect(screen.getByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(update_poll * 1000);
    });
    expect(await screen.findByText('Bi is up to date.', UNMARKED)).toBeOnTheScreen();
    bi.session.reply = answering({ channel: 'beta' });
    await fireEvent.press(beta());
    await act(async () => agree(alert));
    expect(await screen.findByText(CHECKING, UNMARKED)).toBeOnTheScreen();
  });

  test('a channel change not answered in time: the page checks from the read that shows it come', async () => {
    const alert = dialogs();
    const bi = await withBi();
    const { reads, transport } = timingOut(bi);
    const { update_poll, follow_after_request } = runtimeSettings().devices;
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
    await act(async () => agree(alert));
    expect(await screen.findByText(TIMEOUT, UNMARKED)).toBeOnTheScreen();
    // Whether its channel changed is not known yet: the page does not say that it checks one.
    expect(screen.queryByText(CHECKING, UNMARKED)).toBeNull();
    // The request reaches the device late, which answers as the cloud link's
    // update-requests.json has it: first its channel, with nothing available yet...
    const answer = 6000;
    await advance(answer);
    bi.report({ channel: 'beta' });
    // The reads drift a little, since each one starts the next poll: a poll and a half.
    const seen = 1.5 * update_poll * 1000;
    await advance(seen);
    expect(screen.getByRole('radio', { name: /^Beta/ })).toBeChecked();
    expect(screen.getByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    // ...then what the channel's file offers, once it has read it: a second after the while
    // that followed the 504, within the one that its answer started.
    await advance((follow_after_request + 1) * 1000 - answer - seen);
    bi.report({ channel: 'beta', available: '0.9.0-beta.1' });
    await advance(2 * update_poll * 1000);
    expect(screen.getByText('Version 0.9.0-beta.1 is available.', UNMARKED)).toBeOnTheScreen();
    // Then the page stops reading it.
    await advance(follow_after_request * 1000);
    const after = reads.count;
    await advance(3 * update_poll * 1000);
    expect(reads.count).toBe(after);
  });

  test('a request not answered in time within a channel check: the page still says the device checks', async () => {
    const alert = dialogs();
    const bi = await withBi();
    bi.session.reply = answering({ channel: 'beta' });
    const { late, transport } = timingOut(bi);
    late.on = false;
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
    await act(async () => agree(alert));
    expect(await screen.findByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    await advance(2000);
    late.on = true;
    await fireEvent.press(screen.getByRole('switch', { name: 'Automatic updates' }));
    expect(await screen.findByText(TIMEOUT, UNMARKED)).toBeOnTheScreen();
    expect(screen.getByText(CHECKING, UNMARKED)).toBeOnTheScreen();
    // The check ends in its own time, which the other request did not start again.
    const { follow_after_request } = runtimeSettings().devices;
    await advance((follow_after_request - 1) * 1000);
    expect(screen.getByText('Bi is up to date.', UNMARKED)).toBeOnTheScreen();
  });

  test('a channel change not answered in time, then answered when asked again: the page says it checks', async () => {
    const alert = dialogs();
    const bi = await withBi();
    bi.session.reply = answering({ channel: 'beta' });
    const { late, transport } = timingOut(bi);
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
    await act(async () => agree(alert));
    expect(await screen.findByText(TIMEOUT, UNMARKED)).toBeOnTheScreen();
    expect(screen.queryByText(CHECKING, UNMARKED)).toBeNull();
    await advance(2000);
    late.on = false;
    await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
    await act(async () => agree(alert));
    expect(await screen.findByText(CHECKING, UNMARKED)).toBeOnTheScreen();
  });

  // Each row has the cloud's answer to the install, if not the simulated cloud's: Jest's `each`
  // takes a test whose parameters outnumber its row's values for one that calls `done`.
  test.each<[string, string, CloudResponse | undefined]>([
    [
      'a refusal',
      'This update is no longer offered. The page shows what Bi reports now.',
      undefined,
    ],
    // Any other 4xx: the request did not reach the device (the app API 1.13).
    [
      'a device gone offline since the page read it',
      'Bi is offline, so it cannot take this now.',
      undefined,
    ],
    // But a 404: the device left the home before the cloud read it back, whose reads answer 404.
    ['a device gone from the home meanwhile', FAILED, problem(404, 'gone').response],
    // An answer that the app cannot read says what its status says.
    [
      'a 4xx that the app cannot read',
      FAILED,
      { status: 409, headers: {}, body: new Uint8Array() },
    ],
  ])(
    '%s: said, the device read once, and not followed',
    async (why, said, instead) => {
      const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
      bi.session.reply = async () => ({ error: 'update_unavailable' });
      const { reads, transport } = counting(bi, (request) =>
        request.target.endsWith(':installUpdate') ? instead : undefined,
      );
      await look(bi, 'linh', transport);
      if (why === 'a device gone offline since the page read it') {
        bi.cloud.disconnectDevice(bi.robot.key);
      }
      const before = reads.count;
      await fireEvent.press(screen.getByRole('button', INSTALL));
      expect(await screen.findByText(said, UNMARKED)).toBeOnTheScreen();
      await waitFor(() => expect(reads.count).toBeGreaterThan(before));
      const after = reads.count;
      await act(async () => pause(1.5 * POLL));
      expect(reads.count).toBe(after);
    },
    POLLING,
  );

  test('while the device is asked to install, Install now is busy, and nothing else is offered', async () => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    const refusal = held();
    bi.session.reply = refusal.reply;
    await look(bi);
    await fireEvent.press(screen.getByRole('button', INSTALL));
    await waitFor(() => expect(screen.getByRole('button', INSTALL)).toBeBusy());
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeDisabled();
    await act(async () => refusal.answer({ error: 'update_unavailable' }));
    expect(
      await screen.findByText(
        'This update is no longer offered. The page shows what Bi reports now.',
        UNMARKED,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', INSTALL)).not.toBeBusy();
  });

  test('the answer shows at once, while the device is read again', async () => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    bi.session.reply = answering({
      available: '0.8.0',
      install: { version: '0.8.0', state: 'waiting', waiting_for: 'charger' },
    });
    let hold = false;
    const reading: Transport = {
      send: async (request: CloudRequest): Promise<CloudResponse> => {
        if (hold && request.method === 'GET') await new Promise<void>(() => {});
        return bi.cloud.send(request);
      },
    };
    await look(bi, 'linh', reading);
    hold = true;
    await fireEvent.press(screen.getByRole('button', INSTALL));
    expect(
      await screen.findByText('0.8.0 will install once Bi is on its charger.', UNMARKED),
    ).toBeOnTheScreen();
  });

  test('a channel that the app does not know shows by its code', async () => {
    await look(
      await withBi({ ...UPDATING, update: { ...UPDATE, channels: ['stable', 'nightly'] } }),
    );
    expect(screen.getByRole('radio', { name: 'nightly' })).toBeOnTheScreen();
  });

  test.each([
    ['update_in_progress', 'Bi has started installing, and the install cannot be stopped now.'],
    ['update_unavailable', 'This update is no longer offered. The page shows what Bi reports now.'],
    ['not_supported', 'Bi does not take this request.'],
  ])('the device refuses with %s: said, and read again', async (error, said) => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    bi.session.reply = async () => ({ error });
    const { reads, transport } = counting(bi);
    await look(bi, 'linh', transport);
    const before = reads.count;
    await fireEvent.press(screen.getByRole('button', INSTALL));
    expect(await screen.findByText(said, UNMARKED)).toBeOnTheScreen();
    await waitFor(() => expect(reads.count).toBeGreaterThan(before));
  });

  test('a refusal for the role, by a cloud of 1.17, is said', async () => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    const transport = roleRequired(bi.cloud, (request) =>
      request.target.endsWith(':installUpdate'),
    );
    await look(bi, 'minh', transport);
    await fireEvent.press(screen.getByRole('button', INSTALL));
    expect(await screen.findByText(ROLE_REFUSED)).toBeOnTheScreen();
    expect(bi.session.asked).toEqual([]);
  });

  test('no answer in time is said, and the device read again', async () => {
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0' } });
    const { reads, transport } = counting(bi, (request) =>
      request.target.endsWith(':installUpdate')
        ? { status: 504, headers: {}, body: new Uint8Array() }
        : undefined,
    );
    await look(bi, 'linh', transport);
    const before = reads.count;
    await fireEvent.press(screen.getByRole('button', INSTALL));
    expect(
      await screen.findByText(
        'Bi did not answer in time. The page shows what it reports now.',
        UNMARKED,
      ),
    ).toBeOnTheScreen();
    await waitFor(() => expect(reads.count).toBeGreaterThan(before));
  });

  test.each([
    ['no answer at all', 'none', LOST],
    ['a 500', 500, LOST],
    ['a 502', 502, LOST],
    ['a 503', 503, LOST],
    ['a 504', 504, TIMEOUT],
  ] as const)(
    'a channel change whose answer is lost, %s: said, and the page follows the device to what its new channel offers',
    async (_, lost, said) => {
      const alert = dialogs();
      const bi = await withBi();
      // The device takes the change at once, but its answer does not reach the page (the app API
      // 1.13, Updating a device: What the answer says of the outcome).
      bi.session.reply = answering({ channel: 'beta' });
      const { reads, transport } = losing(bi, lost);
      jest.useFakeTimers();
      await look(bi, 'linh', transport);
      await fireEvent.press(screen.getByRole('radio', { name: /^Beta/ }));
      await act(async () => agree(alert));
      expect(await screen.findByText(said, UNMARKED)).toBeOnTheScreen();
      await advance(500);
      const answered = reads.count;
      // It reads beta's file a few seconds after its answer, and reports what beta offers.
      await advance(3000);
      bi.report({ channel: 'beta', available: '0.9.0-beta.1' });
      await advance(2 * POLL);
      expect(reads.count).toBeGreaterThan(answered);
      expect(screen.getByText('Version 0.9.0-beta.1 is available.', UNMARKED)).toBeOnTheScreen();
      // What the page says beside it still holds: it shows what the device reports.
      expect(screen.getByText(said, UNMARKED)).toBeOnTheScreen();
    },
  );

  test('the page follows an install, reading the device while it goes', async () => {
    const waiting = { version: '0.8.0', state: 'waiting', waiting_for: 'idle' };
    const bi = await withBi({
      ...UPDATING,
      update: { ...UPDATE, available: '0.8.0', install: waiting },
    });
    jest.useFakeTimers();
    await look(bi);
    bi.report({
      available: '0.8.0',
      install: { version: '0.8.0', state: 'downloading', progress: 7 },
    });
    await act(async () => {
      jest.advanceTimersByTime(runtimeSettings().devices.update_poll * 1000);
    });
    expect(await screen.findByText('Downloading 0.8.0', UNMARKED)).toBeOnTheScreen();
  });

  test(
    'a device up to date is not read again',
    async () => {
      const bi = await withBi();
      const { reads, transport } = counting(bi);
      await look(bi, 'linh', transport);
      const before = reads.count;
      bi.report({ available: '0.8.0' });
      await act(async () => pause(2.5 * POLL));
      expect(reads.count).toBe(before);
      expect(screen.getByText('Bi is up to date.', UNMARKED)).toBeOnTheScreen();
    },
    POLLING,
  );
});

describe('a read that fails', () => {
  test('before the page has read the device: why, and it reads again when asked', async () => {
    const bi = await withBi();
    const { down, transport } = failing(bi);
    down.on = true;
    jest.useFakeTimers();
    await renderScreen(
      <Account transport={transport} secrets={bi.linh.secrets}>
        <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />
      </Account>,
    );
    await advance(RETRIED);
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    down.on = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await advance(100);
    expect(screen.getByRole('header', { name: 'About this device' })).toBeOnTheScreen();
  });

  test('over a list read before the device was added: why, not that the device left', async () => {
    const bi = await withBi();
    const { down, transport } = failing(bi);
    // Set-up writes no new device into the cache, so the home's devices may be a list read before
    // Bi was added, a minute ago: stale, and without Bi.
    const queries = newQueryClient(runtimeSettings().queries);
    queries.setQueryData(devicesOf(bi.home.id), [], { updatedAt: Date.now() - 60_000 });
    down.on = true;
    jest.useFakeTimers();
    await renderScreen(
      <Account transport={transport} secrets={bi.linh.secrets} queries={queries}>
        <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />
      </Account>,
    );
    await advance(1000);
    // While the first read and its retries are under way, the list from before tells nothing of
    // Bi: the page's shape.
    expect(screen.getByLabelText('Loading this device')).toBeOnTheScreen();
    expect(screen.queryByText(MISSING)).toBeNull();
    await advance(RETRIED);
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.queryByText(MISSING)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await advance(100);
    // The read and its retries take a while, which the page says.
    expect(screen.getByRole('button', { name: 'Try again' })).toBeBusy();
    down.on = false;
    await advance(RETRIED);
    expect(screen.getByRole('header', { name: 'About this device' })).toBeOnTheScreen();
  });

  test('over a list read before the device was added, the phone offline: its shape, until a read', async () => {
    const bi = await withBi();
    const queries = newQueryClient(runtimeSettings().queries);
    queries.setQueryData(HOMES, (await bi.linh.api.homes()).homes);
    queries.setQueryData(devicesOf(bi.home.id), [], { updatedAt: Date.now() - 60_000 });
    // TanStack Query holds the read while the phone is offline: it tells nothing yet.
    onlineManager.setOnline(false);
    try {
      await renderScreen(
        <Account transport={bi.cloud} secrets={bi.linh.secrets} queries={queries}>
          <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />
        </Account>,
      );
      expect(await screen.findByLabelText('Loading this device')).toBeOnTheScreen();
      await pause(500);
      expect(screen.queryByText(MISSING)).toBeNull();
      await act(async () => onlineManager.setOnline(true));
      expect(await screen.findByRole('header', { name: 'About this device' })).toBeOnTheScreen();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test('over a fresh list read before the device was added: read again at once', async () => {
    const bi = await withBi();
    // Read a moment ago, before Bi was added: fresh, which TanStack Query does not read again as
    // a page opens.
    const queries = newQueryClient(runtimeSettings().queries);
    queries.setQueryData(devicesOf(bi.home.id), []);
    await renderScreen(
      <Account transport={bi.cloud} secrets={bi.linh.secrets} queries={queries}>
        <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />
      </Account>,
    );
    expect(await screen.findByRole('header', { name: 'About this device' })).toBeOnTheScreen();
  });

  test('while the page follows an install: the page stays, and says it may be out of date', async () => {
    const install = { version: '0.8.0', state: 'downloading', progress: 7 };
    const bi = await withBi({ ...UPDATING, update: { ...UPDATE, available: '0.8.0', install } });
    const { down, transport } = failing(bi);
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    down.on = true;
    await advance(POLL + RETRIED);
    // News of a read the person did not ask for: a status, which waits for the reader, not an alert.
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'About this device' })).toBeOnTheScreen();
    expect(screen.getByText('Downloading 0.8.0', UNMARKED)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    down.on = false;
    // The next read that succeeds, of the poll or after a retry's wait, brings the page up to date.
    await advance(POLL + RETRIED);
    expect(screen.queryByText(OUTDATED)).toBeNull();
    expect(screen.queryByText(CANNOT_SERVE)).toBeNull();
  });

  test('after a request: the page stays, and Refresh reads the device again at once', async () => {
    const bi = await withBi();
    const { down, devices, transport } = failing(bi);
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    down.on = true;
    await fireEvent.press(screen.getByRole('switch', { name: 'Automatic updates' }));
    await advance(RETRIED);
    expect(screen.getByText(OUTDATED)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'About this device' })).toBeOnTheScreen();
    // A read still failing keeps the notice, and the button busy while it is tried again.
    await fireEvent.press(screen.getByRole('button', REFRESH));
    await advance(100);
    expect(screen.getByRole('button', REFRESH)).toBeBusy();
    await advance(RETRIED);
    expect(screen.getByRole('button', REFRESH)).not.toBeBusy();
    expect(screen.getByText(OUTDATED)).toBeOnTheScreen();
    down.on = false;
    const before = devices.count;
    await fireEvent.press(screen.getByRole('button', REFRESH));
    await advance(100);
    expect(devices.count).toBe(before + 1);
    expect(screen.queryByText(OUTDATED)).toBeNull();
  });
});
