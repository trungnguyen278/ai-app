// SPDX-License-Identifier: MIT
// A request that the cloud relays to a device, refused past a rate, on the device's page (the app
// API 1.22, How often a device is asked): what each section says, naming no one, with when to ask
// again; that it sends nothing again by itself, reads the device once, and offers the request
// again only once the wait has passed, even on the page opened again meanwhile; and that turning
// Drop In off is offered meanwhile.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AccessibilityInfo, Platform } from 'react-native';

import { DeviceScreen } from '@/src/devices';
import type {
  CloudRequest,
  CloudResponse,
  DeviceHello,
  SimulatedCloud,
  Transport,
} from '@/src/shared/cloud';
import { problem } from '@/src/shared/cloud/adapters/simulated/wire';

import { Account, signedIn, simulatedCloud } from '../account/render';
import { goOffline, goOnline, renderScreen } from '../render';
import { Robot } from '../shared/cloud/robot';
import { Session, stable, UPDATING } from '../shared/cloud/updating';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
const CHANGE = { name: 'Change Wi-Fi network' };
const INSTALL = { name: 'Install now' };
const CANCEL = { name: 'Cancel the update' };
const SWITCH = { name: 'Allow Drop In' };

/** A robot of the cloud link 3.16 that updates itself, takes Drop Ins, and opens set-up on
 *  request, with an update that its channel offers. */
const RELAYED: DeviceHello = {
  ...UPDATING,
  link: '3.16',
  update: { ...UPDATING.update, available: '0.8.0' },
  drop_in: { on: false },
  allowed_classes: ['informational', 'privacy'],
  setup: { open: false },
};

/** `text` as a notice's name, whatever isolating marks MF2 puts around its values. */
function unmarked(text: string): RegExp {
  const marks = '[\\u2066-\\u2069]*';
  const escaped = [...text].map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${marks}${escaped.join(marks)}${marks}$`);
}

/** What a section says of a request refused past a rate, with `seconds` to wait. */
function waiting(seconds: number, unit = seconds === 1 ? 'second' : 'seconds') {
  return unmarked(`Too many requests in a short time. Try again in ${seconds} ${unit}.`);
}

/** Linh's home, with Minh a member, and her robot Bi online, which takes every relayed request. */
async function withBi() {
  const linh = await signedIn('Linh', simulatedCloud());
  const home = await linh.api.createHome(HOME);
  const minh = await signedIn('Minh', linh.cloud);
  const { code } = await linh.api.createInvitation(home.id);
  await minh.api.acceptInvitation(code);
  const robot = new Robot('4a4ce4bd-2853-43d8-98dc-3dc06daec6e5');
  const { challenge, server } = await linh.api.createDeviceChallenge(home.id);
  const registration = robot.register(challenge, server);
  const { device } = await linh.api.registerDevice(home.id, { registration, name: 'Bi' });
  linh.cloud.publishChannel(stable({ version: '0.8.0' }));
  const session = new Session();
  expect(linh.cloud.connectDevice(robot.key, RELAYED, session)).toBe('hello');
  return { cloud: linh.cloud, home, device, robot, session, linh, minh };
}

type Bi = Awaited<ReturnType<typeof withBi>>;

/**
 * Linh's way to the cloud, which refuses past a rate, with `seconds` to wait, each relayed request
 * that `refused` picks while it says so, before the device hears it, and counts the requests by
 * what they ask.
 */
function limited(
  cloud: SimulatedCloud,
  seconds: number,
  refused: (request: CloudRequest) => boolean,
  meanwhile: () => Promise<unknown> = async () => undefined,
) {
  const sent = { reads: 0, relayed: [] as string[], limiting: true };
  const transport: Transport = {
    send: async (request: CloudRequest): Promise<CloudResponse> => {
      if (request.method === 'GET') sent.reads += 1;
      // The custom methods that the cloud relays to a device (AIP-136): its path's last part.
      const method = /\/devices\/[^/]+:([A-Za-z]+)$/.exec(request.target)?.[1];
      if (method !== undefined) sent.relayed.push(`${method} ${request.body ?? ''}`);
      if (sent.limiting && request.method === 'POST' && refused(request)) {
        // What someone else did meanwhile, which the read after the refusal shows.
        await meanwhile();
        return problem(429, 'too many requests', { 'retry-after': String(seconds) }).response;
      }
      return cloud.send(request);
    },
  };
  return { sent, transport };
}

const relayedTo = (action: string) => (request: CloudRequest) =>
  request.target.endsWith(`:${action}`);

const turningOn = (request: CloudRequest) =>
  relayedTo('configureDropIn')(request) && request.body === '{"on":true}';

async function look(bi: Bi, transport: Transport, who: 'linh' | 'minh' = 'linh') {
  await renderScreen(
    <Account transport={transport} secrets={bi[who].secrets}>
      <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />
    </Account>,
  );
  await screen.findByRole('header', { name: 'About this device' });
}

/** The device's page, which Linh leaves and opens again, her session and its cache kept. */
async function reopenable(bi: Bi, transport: Transport) {
  const tree = (shown: boolean) => (
    <Account transport={transport} secrets={bi.linh.secrets}>
      {shown && <DeviceScreen homeId={bi.home.id} deviceId={bi.device.id} />}
    </Account>
  );
  await renderScreen(tree(true));
  await screen.findByRole('header', { name: 'About this device' });
  return {
    leave: async () => {
      await screen.rerender(tree(false));
      expect(screen.queryByRole('header', { name: 'About this device' })).toBeNull();
    },
    open: async () => {
      await screen.rerender(tree(true));
      await screen.findByRole('header', { name: 'About this device' });
    },
  };
}

async function advance(ms: number) {
  for (let done = 0; done < ms; done += 100) {
    await act(async () => {
      jest.advanceTimersByTime(Math.min(100, ms - done));
    });
  }
}

beforeEach(() => jest.mocked(router.push).mockClear());

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('opening set-up past a rate', () => {
  test('says when to ask again, naming no one, sends nothing again by itself, reads the device once, and offers it again once the wait has passed', async () => {
    const bi = await withBi();
    const { sent, transport } = limited(bi.cloud, 6, relayedTo('openSetup'));
    await look(bi, transport);
    jest.useFakeTimers();
    const reads = sent.reads;
    await fireEvent.press(screen.getByRole('button', CHANGE));
    expect(await screen.findByRole('alert', { name: waiting(6) })).toBeOnTheScreen();
    expect(screen.getByRole('button', CHANGE)).toBeDisabled();
    expect(router.push).not.toHaveBeenCalled();
    await waitFor(() => expect(sent.reads).toBe(reads + 1));
    expect(bi.session.setupOpens).toBe(0);
    // Nothing is sent again by itself, while the wait runs or after it.
    await advance(5_900);
    expect(screen.getByRole('button', CHANGE)).toBeDisabled();
    await advance(200);
    await waitFor(() => expect(screen.getByRole('button', CHANGE)).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sent.relayed).toHaveLength(1);
    expect(sent.reads).toBe(reads + 1);
    // Asked again once its time has passed, the request reaches the device.
    sent.limiting = false;
    await fireEvent.press(screen.getByRole('button', CHANGE));
    await waitFor(() => expect(bi.session.setupOpens).toBe(1));
  });

  test('says a longer wait in minutes, rounded up', async () => {
    const bi = await withBi();
    const { transport } = limited(bi.cloud, 61, relayedTo('openSetup'));
    await look(bi, transport);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    expect(await screen.findByRole('alert', { name: waiting(2, 'minutes') })).toBeOnTheScreen();
  });
});

describe('an update request past a rate', () => {
  test('says when to ask again, and offers none of the requests until then', async () => {
    const bi = await withBi();
    const { sent, transport } = limited(bi.cloud, 36, relayedTo('installUpdate'));
    await look(bi, transport);
    jest.useFakeTimers();
    await fireEvent.press(await screen.findByRole('button', INSTALL));
    expect(await screen.findByRole('alert', { name: waiting(36) })).toBeOnTheScreen();
    expect(screen.getByRole('button', INSTALL)).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /^Beta/ })).toBeDisabled();
    expect(bi.session.asked).toEqual([]);
    await advance(36_100);
    await waitFor(() => expect(screen.getByRole('button', INSTALL)).toBeEnabled());
    expect(screen.getByRole('switch', { name: 'Automatic updates' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /^Beta/ })).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sent.relayed).toHaveLength(1);
  });

  test('offers no Cancel of an install that waits until the wait has passed', async () => {
    const bi = await withBi();
    bi.cloud.reportUpdate(bi.robot.key, {
      ...UPDATING.update,
      available: '0.8.0',
      install: { version: '0.8.0', state: 'waiting', waiting_for: 'idle' },
    });
    const { transport } = limited(bi.cloud, 6, relayedTo('cancelUpdate'));
    await look(bi, transport);
    jest.useFakeTimers();
    await fireEvent.press(await screen.findByRole('button', CANCEL));
    expect(await screen.findByRole('alert', { name: waiting(6) })).toBeOnTheScreen();
    expect(screen.getByRole('button', CANCEL)).toBeDisabled();
    await advance(6_100);
    await waitFor(() => expect(screen.getByRole('button', CANCEL)).toBeEnabled());
  });
});

describe('turning Drop In on past a rate', () => {
  test('says when to ask again, and offers it again only then', async () => {
    const bi = await withBi();
    const { sent, transport } = limited(bi.cloud, 6, turningOn);
    await look(bi, transport);
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('switch', SWITCH));
    expect(await screen.findByRole('alert', { name: waiting(6) })).toBeOnTheScreen();
    expect(screen.getByRole('switch', SWITCH)).toBeDisabled();
    expect(bi.session.dropIns).toEqual([]);
    await advance(6_100);
    await waitFor(() => expect(screen.getByRole('switch', SWITCH)).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sent.relayed).toHaveLength(1);
  });

  test('leaves turning it off offered meanwhile, which is never refused for a rate', async () => {
    const bi = await withBi();
    // Someone else turns it on meanwhile, which the read after the refusal shows.
    const { sent, transport } = limited(bi.cloud, 60, turningOn, () =>
      bi.minh.api.configureDropIn(bi.home.id, bi.device.id, true),
    );
    await look(bi, transport);
    await fireEvent.press(screen.getByRole('switch', SWITCH));
    expect(await screen.findByRole('alert', { name: waiting(1, 'minute') })).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByRole('switch', SWITCH)).toBeChecked());
    expect(screen.getByRole('switch', SWITCH)).toBeEnabled();
    await fireEvent.press(screen.getByRole('switch', SWITCH));
    await waitFor(() => expect(bi.session.dropIns).toEqual([true, false]));
    expect(sent.relayed.at(-1)).toBe('configureDropIn {"on":false}');
    // The wait still runs for turning it on, which the page still says.
    await waitFor(() => expect(screen.getByRole('switch', SWITCH)).not.toBeChecked());
    expect(screen.getByRole('switch', SWITCH)).toBeDisabled();
    expect(screen.getByRole('alert', { name: waiting(1, 'minute') })).toBeOnTheScreen();
  });
});

test('offline, a wait that has passed leaves the request waiting for the network alone', async () => {
  const bi = await withBi();
  const { transport } = limited(bi.cloud, 1, relayedTo('openSetup'));
  await look(bi, transport);
  jest.useFakeTimers();
  await fireEvent.press(screen.getByRole('button', CHANGE));
  expect(await screen.findByRole('alert', { name: waiting(1) })).toBeOnTheScreen();
  await advance(1_100);
  await waitFor(() => expect(screen.getByRole('button', CHANGE)).toBeEnabled());
  jest.useRealTimers();
  await goOffline();
  try {
    await waitFor(() => expect(screen.getByRole('button', CHANGE)).toBeDisabled());
  } finally {
    await goOnline();
  }
});

describe('the page left and opened again', () => {
  test.each([
    ['opening set-up', relayedTo('openSetup'), 'button', CHANGE],
    ['an update request', relayedTo('installUpdate'), 'button', INSTALL],
    ['turning Drop In on', turningOn, 'switch', SWITCH],
  ] as const)(
    'within the wait of %s, says what is left of it, and offers the request again only once it has passed',
    async (_, refused, role, name) => {
      const bi = await withBi();
      const { sent, transport } = limited(bi.cloud, 6, refused);
      const page = await reopenable(bi, transport);
      jest.useFakeTimers();
      await fireEvent.press(await screen.findByRole(role, name));
      expect(await screen.findByRole('alert', { name: waiting(6) })).toBeOnTheScreen();
      await page.leave();
      await advance(2_000);
      await page.open();
      expect(screen.getByRole(role, name)).toBeDisabled();
      expect(screen.getByRole('alert', { name: waiting(4) })).toBeOnTheScreen();
      await advance(4_100);
      await waitFor(() => expect(screen.getByRole(role, name)).toBeEnabled());
      expect(screen.queryByRole('alert')).toBeNull();
      expect(sent.relayed).toHaveLength(1);
    },
  );

  test('once the wait has passed, says nothing of it, not even to VoiceOver for a moment', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const announce = AccessibilityInfo.announceForAccessibilityWithOptions as jest.Mock;
    const bi = await withBi();
    const { transport } = limited(bi.cloud, 1, relayedTo('openSetup'));
    const page = await reopenable(bi, transport);
    jest.useFakeTimers();
    announce.mockClear();
    await fireEvent.press(screen.getByRole('button', CHANGE));
    expect(await screen.findByRole('alert', { name: waiting(1) })).toBeOnTheScreen();
    const said = (call: unknown[]) => waiting(1).test(String(call[0]));
    expect(announce.mock.calls.filter(said)).toHaveLength(1);
    await page.leave();
    await advance(1_100);
    await page.open();
    expect(screen.getByRole('button', CHANGE)).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(announce.mock.calls.filter(said)).toHaveLength(1);
  });
});
