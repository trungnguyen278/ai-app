// SPDX-License-Identifier: MIT
// A device's Wi-Fi network on its page, on the simulated cloud, which relays the request to open
// set-up to the device's side of its session (the app API 1.19, Opening set-up): for which devices
// it shows, who asks, set-up already open, a device not connected, offline, each refusal, and how
// the page follows a request whose outcome is unknown.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import { DeviceScreen } from '@/src/devices';
import {
  Unreachable,
  type CloudRequest,
  type CloudResponse,
  type DeviceHello,
  type SetupAnswer,
  type Transport,
} from '@/src/shared/cloud';
import { typed } from '@/src/shared/cloud/adapters/simulated/wire';
import { runtimeSettings } from '@/src/shared/config';

import { Account, signedIn, simulatedCloud } from '../account/render';
import { goOffline, goOnline, renderScreen } from '../render';
import { ROLE_REFUSED, roleRequired } from '../shared/cloud/failing';
import { Robot } from '../shared/cloud/robot';
import { Session, UPDATING } from '../shared/cloud/updating';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
const UNMARKED = { normalizer: (text: string) => text.replace(/[\u2066-\u2069]/g, '') };
const HEADER = { name: 'Wi-Fi network' };
const CHANGE = { name: 'Change Wi-Fi network' };
const CONTINUE = { name: 'Continue set-up' };
const SET_UP = { name: 'Set up Wi-Fi' };
const RETRY = { name: 'Try again' };
const DETAIL =
  'Bi opens set-up and shows a code on its screen. Stay close to it to choose its new network.';
const OPEN =
  'Set-up is open on Bi, and its screen shows a code. Stay close to it to choose its new network.';
const AWAY =
  'Bi is not connected. If it has lost its Wi-Fi network, it opens set-up by itself after a while, and its screen shows a code. You can also open set-up on Bi. Then, close to it, set up its network here.';
const UNSUPPORTED =
  'Bi no longer opens set-up from the app. Open set-up on it, then choose Add a device in its home.';
const TIMEOUT = 'Bi did not answer in time. The page shows what it reports now.';
const LOST = 'The answer from Bi did not come through. The page shows what it reports now.';
/** The time between reads of a device that the page follows, in milliseconds. */
const POLL = runtimeSettings().devices.update_poll * 1000;

/** The hello of a robot that opens set-up on request, set-up closed. */
const OPENING: DeviceHello = { ...UPDATING, link: '3.16', setup: { open: false } };

const push = jest.mocked(router.push);

/** Linh's home, with Minh a member, and her robot Bi, online with `hello` unless not. */
async function withBi(hello: DeviceHello = OPENING, connected = true) {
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
  linh.cloud.connectDevice(robot.key, hello, session);
  if (!connected) linh.cloud.disconnectDevice(robot.key);
  const setUp = `/homes/${home.id}/devices/${device.id}/network`;
  return { cloud: linh.cloud, home, device, robot, session, linh, minh, setUp };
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

/** Linh's way to the cloud, on which her requests to open set-up get `instead`. */
function answering(bi: Bi, instead: CloudResponse | 'none') {
  const reads = { count: 0 };
  const transport: Transport = {
    send: async (request: CloudRequest): Promise<CloudResponse> => {
      if (request.method === 'GET') reads.count += 1;
      if (request.method !== 'POST' || !request.target.endsWith(':openSetup')) {
        return bi.cloud.send(request);
      }
      if (instead === 'none') throw new Unreachable('timeout');
      return instead;
    },
  };
  return { reads, transport };
}

async function advance(ms: number) {
  for (let done = 0; done < ms; done += 100) {
    await act(async () => {
      jest.advanceTimersByTime(Math.min(100, ms - done));
    });
  }
}

beforeEach(() => push.mockClear());

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('the section shows', () => {
  test('for a device that opens set-up on request, among its settings, with the request', async () => {
    await look(await withBi());
    expect(screen.getByRole('header', HEADER)).toBeOnTheScreen();
    expect(screen.getByText(DETAIL, UNMARKED)).toBeOnTheScreen();
    expect(screen.getByRole('button', CHANGE)).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test.each([
    ['of the cloud link 3.15', { ...OPENING, link: '3.15' }],
    ['that sends no setup', UPDATING],
  ])('for no device %s', async (_, hello) => {
    await look(await withBi(hello));
    expect(screen.queryByRole('header', HEADER)).toBeNull();
    expect(screen.queryByRole('button', CHANGE)).toBeNull();
  });
});

describe('the request', () => {
  test('opens set-up on the device, and then set-up for it, with no question first', async () => {
    const bi = await withBi();
    await look(bi);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    await waitFor(() => expect(push).toHaveBeenCalledWith(bi.setUp));
    expect(bi.session.setupOpens).toBe(1);
    // The page shows the device as its answer left it.
    expect(await screen.findByText(OPEN, UNMARKED)).toBeOnTheScreen();
  });

  // The app API 1.19: the owner or a member.
  test('is a member’s too', async () => {
    const bi = await withBi();
    await look(bi, 'minh');
    await fireEvent.press(screen.getByRole('button', CHANGE));
    await waitFor(() => expect(push).toHaveBeenCalledWith(bi.setUp));
    expect(bi.session.setupOpens).toBe(1);
  });

  test('that the device answers with set-up still closed leads nowhere', async () => {
    const bi = await withBi();
    bi.session.setupReply = async () => ({ setup: { open: false } });
    await look(bi);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    await waitFor(() => expect(bi.session.setupOpens).toBe(1));
    await waitFor(() => expect(screen.getByRole('button', CHANGE)).toBeEnabled());
    expect(push).not.toHaveBeenCalled();
  });

  test('is busy while the device is asked', async () => {
    const bi = await withBi();
    let give: ((answer: SetupAnswer) => void) | undefined;
    bi.session.setupReply = () =>
      new Promise<SetupAnswer>((resolve) => {
        give = resolve;
      });
    await look(bi);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    await waitFor(() => expect(screen.getByRole('button', CHANGE)).toBeBusy());
    expect(push).not.toHaveBeenCalled();
    await act(async () => give?.({ setup: { open: true } }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(bi.setUp));
  });

  test('its answer shows at once, while the device is read again', async () => {
    const bi = await withBi();
    let hold = false;
    const reading: Transport = {
      send: async (request: CloudRequest): Promise<CloudResponse> => {
        if (hold && request.method === 'GET') await new Promise<void>(() => {});
        return bi.cloud.send(request);
      },
    };
    await look(bi, 'linh', reading);
    hold = true;
    await fireEvent.press(screen.getByRole('button', CHANGE));
    expect(await screen.findByText(OPEN, UNMARKED)).toBeOnTheScreen();
    expect(screen.getByRole('button', CONTINUE)).toBeOnTheScreen();
  });

  test('waits while the phone is offline', async () => {
    await look(await withBi());
    await goOffline();
    expect(screen.getByRole('button', CHANGE)).toBeDisabled();
    await goOnline();
    expect(screen.getByRole('button', CHANGE)).toBeEnabled();
  });
});

describe('set-up already open', () => {
  test('goes on with it, asking the cloud nothing', async () => {
    const bi = await withBi({ ...OPENING, setup: { open: true } });
    await look(bi);
    expect(screen.getByText(OPEN, UNMARKED)).toBeOnTheScreen();
    expect(screen.queryByRole('button', CHANGE)).toBeNull();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(push).toHaveBeenCalledWith(bi.setUp);
    expect(bi.session.setupOpens).toBe(0);
  });
});

describe('a device not connected', () => {
  test('is said to open set-up by itself or on it, and set-up goes by it', async () => {
    const bi = await withBi(OPENING, false);
    await look(bi);
    expect(screen.getByText(AWAY, UNMARKED)).toBeOnTheScreen();
    expect(screen.queryByRole('button', CHANGE)).toBeNull();
    await fireEvent.press(screen.getByRole('button', SET_UP));
    expect(push).toHaveBeenCalledWith(bi.setUp);
  });

  // The app API 1.19, Opening set-up: "After device_not_connected, the app says so".
  test('as the cloud finds it, while the page still showed it connected, is said so too', async () => {
    const bi = await withBi();
    await look(bi);
    bi.cloud.disconnectDevice(bi.robot.key);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    const named = AWAY.split('Bi').join('\u2068Bi\u2069');
    expect(await screen.findByRole('status', { name: named })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    // Read again since, it reads not connected: the request waits until it is back.
    await waitFor(() => expect(screen.getByText('Offline')).toBeOnTheScreen());
    expect(screen.queryByRole('button', RETRY)).toBeNull();
    await fireEvent.press(screen.getByRole('button', SET_UP));
    expect(push).toHaveBeenCalledWith(bi.setUp);
  });

  // ai-cloud#81: a session that has stopped sending is not connected, though the device may still
  // read connected until the session ends.
  test('as the cloud finds it, while its reads still show it connected, is said so too', async () => {
    const bi = await withBi();
    const refusal = typed('device_not_connected', 'the device is not connected').response;
    const { transport } = answering(bi, refusal);
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    const named = AWAY.split('Bi').join('\u2068Bi\u2069');
    expect(await screen.findByRole('status', { name: named })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', CHANGE)).toBeNull();
    await fireEvent.press(screen.getByRole('button', SET_UP));
    expect(push).toHaveBeenCalledWith(bi.setUp);
  });

  test('as the cloud finds it, may be asked again while its reads show it connected', async () => {
    const bi = await withBi();
    const refusal = typed('device_not_connected', 'the device is not connected').response;
    let refused = false;
    const once: Transport = {
      send: async (request: CloudRequest): Promise<CloudResponse> => {
        if (!refused && request.method === 'POST' && request.target.endsWith(':openSetup')) {
          refused = true;
          return refusal;
        }
        return bi.cloud.send(request);
      },
    };
    await look(bi, 'linh', once);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    const named = AWAY.split('Bi').join('\u2068Bi\u2069');
    expect(await screen.findByRole('status', { name: named })).toBeOnTheScreen();
    await goOffline();
    expect(screen.getByRole('button', RETRY)).toBeDisabled();
    await goOnline();
    await fireEvent.press(screen.getByRole('button', RETRY));
    await waitFor(() => expect(push).toHaveBeenCalledWith(bi.setUp));
    expect(bi.session.setupOpens).toBe(1);
  });
});

describe('the page says', () => {
  test('that the device no longer opens set-up from the app, though its setup went with it', async () => {
    const bi = await withBi();
    await look(bi);
    bi.cloud.connectDevice(bi.robot.key, { ...OPENING, link: '3.15' }, bi.session);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    // The devices read again after the refusal bring the device without its setup.
    await waitFor(() => {
      expect(screen.queryByRole('button', CHANGE)).toBeNull();
      expect(screen.getByText(UNSUPPORTED, UNMARKED)).toBeOnTheScreen();
    });
    expect(screen.getByRole('header', HEADER)).toBeOnTheScreen();
    expect(push).not.toHaveBeenCalled();
  });

  test('that the role does not allow it, refused so', async () => {
    const bi = await withBi();
    const transport = roleRequired(bi.cloud, (request) => request.target.endsWith(':openSetup'));
    await look(bi, 'minh', transport);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    expect(await screen.findByText(ROLE_REFUSED, UNMARKED)).toBeOnTheScreen();
    expect(bi.session.setupOpens).toBe(0);
  });

  test('that a device which answered nothing in time is followed: the page reads it a while', async () => {
    const bi = await withBi();
    const gateway: CloudResponse = { status: 504, headers: {}, body: new Uint8Array() };
    const { reads, transport } = answering(bi, gateway);
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('button', CHANGE));
    expect(await screen.findByText(TIMEOUT, UNMARKED)).toBeOnTheScreen();
    expect(push).not.toHaveBeenCalled();
    // The read after the answer has settled; then set-up opens late, which the device reports.
    await advance(500);
    bi.cloud.reportSetup(bi.robot.key, { open: true });
    const before = reads.count;
    await advance(2 * POLL);
    expect(reads.count).toBeGreaterThan(before);
    expect(screen.getByRole('button', CONTINUE)).toBeOnTheScreen();
  });

  test.each([
    ['a 502', { status: 502, headers: {}, body: new Uint8Array() } as CloudResponse],
    ['no answer', 'none' as const],
  ])(
    'that the answer did not come through, after %s: the page reads it a while',
    async (_, instead) => {
      const bi = await withBi();
      const { reads, transport } = answering(bi, instead);
      jest.useFakeTimers();
      await look(bi, 'linh', transport);
      await fireEvent.press(screen.getByRole('button', CHANGE));
      expect(await screen.findByText(LOST, UNMARKED)).toBeOnTheScreen();
      await advance(500);
      bi.cloud.reportSetup(bi.robot.key, { open: true });
      const before = reads.count;
      await advance(2 * POLL);
      expect(reads.count).toBeGreaterThan(before);
      expect(screen.getByRole('button', CONTINUE)).toBeOnTheScreen();
    },
  );
});
