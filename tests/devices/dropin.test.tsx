// SPDX-License-Identifier: MIT
// A device's Drop In setting on its page, on the simulated cloud, which relays each change to the
// device's side of its session (the app API 1.17, Dropping in: Its setting): who changes it, the
// phone's own lock before it is turned on, what the page says of the device's `privacy` class,
// offline, and of each refusal, and how it follows a change whose outcome is unknown.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { authenticateAsync, getEnrolledLevelAsync, SecurityLevel } from 'expo-local-authentication';

import { DeviceScreen } from '@/src/devices';
import {
  Unreachable,
  type CloudRequest,
  type CloudResponse,
  type DeviceHello,
  type Transport,
} from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';

import { Account, signedIn, simulatedCloud } from '../account/render';
import { goOffline, goOnline, renderScreen } from '../render';
import { Robot } from '../shared/cloud/robot';
import { Session, UPDATING } from '../shared/cloud/updating';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
const UNMARKED = { normalizer: (text: string) => text.replace(/[\u2066-\u2069]/g, '') };
const SETTING = { name: 'Allow Drop In' };
/** The setting once a change is done: the device's answer, not the change still under way. */
const DONE_ON = { ...SETTING, checked: true, busy: false };
const DONE_OFF = { ...SETTING, checked: false, busy: false };
const NOT_ALLOWED =
  'Bi does not allow what touches privacy, such as hearing the room it is in, so no one can drop in yet.';
const OWNER_ONLY = 'Only the owner of the home can turn Drop In on.';
const OFFLINE = 'Its Drop In can be changed while it is online.';
const TIMEOUT = 'Bi did not answer in time. The page shows what it reports now.';
const LOST = 'The answer from Bi did not come through. The page shows what it reports now.';
/** The time between reads of a device that the page follows, in milliseconds. */
const POLL = runtimeSettings().devices.update_poll * 1000;

/** The hello of a robot that takes Drop Ins, its setting off, whose owner allows `privacy`. */
const DROPPING: DeviceHello = {
  ...UPDATING,
  link: '3.15',
  drop_in: { on: false },
  allowed_classes: ['informational', 'privacy'],
};

const enrolled = jest.mocked(getEnrolledLevelAsync);
const authenticate = jest.mocked(authenticateAsync);

/** Linh's home, with Minh a member, and her robot Bi, online with `hello` unless not. */
async function withBi(hello: DeviceHello = DROPPING, connected = true) {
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
  return { cloud: linh.cloud, home, device, robot, session, linh, minh };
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

/** Linh makes Minh an admin of her home, or a member again. */
async function makeMinh(bi: Bi, role: 'admin' | 'member') {
  const { members } = await bi.linh.api.members(bi.home.id);
  const minh = members.find((member) => member.display_name === 'Minh');
  if (minh === undefined) throw new Error('Minh is not in the home');
  await bi.linh.api.updateMember(bi.home.id, minh.id, { role }, minh.etag);
}

/** Linh's way to the cloud, on which her changes of the setting get `instead`. */
function answering(bi: Bi, instead: CloudResponse | 'none') {
  const reads = { count: 0 };
  const transport: Transport = {
    send: async (request: CloudRequest): Promise<CloudResponse> => {
      if (request.method === 'GET') reads.count += 1;
      if (request.method !== 'POST' || !request.target.endsWith(':configureDropIn')) {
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

beforeEach(() => authenticate.mockClear());

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('the setting shows', () => {
  test('for a device that takes Drop Ins, among its settings, off at first', async () => {
    await look(await withBi());
    expect(screen.getByRole('header', { name: 'Drop In' })).toBeOnTheScreen();
    expect(screen.getByRole('switch', SETTING)).not.toBeChecked();
    expect(screen.getByRole('switch', SETTING)).toBeEnabled();
    expect(screen.queryByText(NOT_ALLOWED, UNMARKED)).toBeNull();
    expect(screen.queryByText(OWNER_ONLY, UNMARKED)).toBeNull();
    expect(screen.queryByText(OFFLINE, UNMARKED)).toBeNull();
  });

  test.each([
    ['of the cloud link 3.14', { ...DROPPING, link: '3.14' }],
    ['that sends none', UPDATING],
  ])('for no device %s', async (_, hello) => {
    await look(await withBi(hello));
    expect(screen.queryByRole('header', { name: 'Drop In' })).toBeNull();
    expect(screen.queryByRole('switch', SETTING)).toBeNull();
  });

  test("for no device while the service's switch is off", async () => {
    const bi = await withBi();
    bi.cloud.allowDropIn(false);
    await look(bi);
    expect(screen.queryByRole('header', { name: 'Drop In' })).toBeNull();
  });

  test('with what the device does not allow, even with it on', async () => {
    await look(
      await withBi({ ...DROPPING, drop_in: { on: true }, allowed_classes: ['informational'] }),
    );
    expect(screen.getByRole('switch', SETTING)).toBeChecked();
    expect(screen.getByText(NOT_ALLOWED, UNMARKED)).toBeOnTheScreen();
  });
});

describe('the owner', () => {
  test("turns it on right after the phone's own lock, and off without it", async () => {
    const bi = await withBi();
    await look(bi);
    enrolled.mockResolvedValueOnce(SecurityLevel.BIOMETRIC_STRONG);
    authenticate.mockResolvedValueOnce({ success: true });
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(await screen.findByRole('switch', DONE_ON)).toBeOnTheScreen();
    expect(authenticate).toHaveBeenCalledTimes(1);
    const [options] = authenticate.mock.calls[0];
    expect(options?.promptMessage?.replace(/[\u2066-\u2069]/g, '')).toBe('Turn on Drop In on Bi');
    expect(options?.cancelLabel).toBe('Cancel');
    expect(bi.session.dropIns).toEqual([true]);
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(await screen.findByRole('switch', DONE_OFF)).toBeOnTheScreen();
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(bi.session.dropIns).toEqual([true, false]);
  });

  test('turns nothing on when the lock is given up', async () => {
    const bi = await withBi();
    await look(bi);
    enrolled.mockResolvedValueOnce(SecurityLevel.SECRET);
    authenticate.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
    await fireEvent.press(screen.getByRole('switch', SETTING));
    await waitFor(() => expect(authenticate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('switch', SETTING)).toBeEnabled());
    expect(screen.getByRole('switch', SETTING)).not.toBeChecked();
    expect(bi.session.dropIns).toEqual([]);
  });

  test('of a phone with no lock is asked nothing more', async () => {
    const bi = await withBi();
    await look(bi);
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(await screen.findByRole('switch', DONE_ON)).toBeOnTheScreen();
    expect(authenticate).not.toHaveBeenCalled();
    expect(bi.session.dropIns).toEqual([true]);
  });

  test('changes it while the device is online, and says so', async () => {
    await look(await withBi(DROPPING, false));
    expect(screen.getByRole('switch', SETTING)).toBeDisabled();
    expect(screen.getByText(OFFLINE, UNMARKED)).toBeOnTheScreen();
  });

  test('changes it while the phone is online', async () => {
    await look(await withBi());
    await goOffline();
    expect(screen.getByRole('switch', SETTING)).toBeDisabled();
    expect(screen.queryByText(OFFLINE, UNMARKED)).toBeNull();
    await goOnline();
    expect(screen.getByRole('switch', SETTING)).toBeEnabled();
  });
});

describe('an admin', () => {
  test('turns it off, and is told that only the owner turns it on', async () => {
    const bi = await withBi({ ...DROPPING, drop_in: { on: true } });
    await makeMinh(bi, 'admin');
    await look(bi, 'minh');
    expect(screen.queryByText(OWNER_ONLY, UNMARKED)).toBeNull();
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(await screen.findByRole('switch', DONE_OFF)).toBeOnTheScreen();
    expect(screen.getByRole('switch', SETTING)).toBeDisabled();
    expect(screen.getByText(OWNER_ONLY, UNMARKED)).toBeOnTheScreen();
    expect(bi.session.dropIns).toEqual([false]);
    expect(authenticate).not.toHaveBeenCalled();
  });

  test('made a member meanwhile is refused, and told so', async () => {
    const bi = await withBi({ ...DROPPING, drop_in: { on: true } });
    await makeMinh(bi, 'admin');
    await look(bi, 'minh');
    await makeMinh(bi, 'member');
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(
      await screen.findByText('Your role in this home does not allow this.', UNMARKED),
    ).toBeOnTheScreen();
    expect(bi.session.dropIns).toEqual([]);
  });
});

test('a member sees the setting, with no control and nothing said of the owner', async () => {
  const bi = await withBi({ ...DROPPING, drop_in: { on: true } });
  await look(bi, 'minh');
  expect(screen.getByRole('switch', SETTING)).toBeChecked();
  expect(screen.getByRole('switch', SETTING)).toBeDisabled();
  expect(screen.queryByText(OWNER_ONLY, UNMARKED)).toBeNull();
  expect(screen.queryByText(OFFLINE, UNMARKED)).toBeNull();
});

describe('the page says', () => {
  test('that the device is offline, when it left before the change', async () => {
    const bi = await withBi();
    await look(bi);
    bi.cloud.disconnectDevice(bi.robot.key);
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(
      await screen.findByText('Bi is offline, so it cannot take this now.', UNMARKED),
    ).toBeOnTheScreen();
  });

  test("that Drop In is no longer available, though the device's setting went with it", async () => {
    const bi = await withBi();
    await look(bi);
    bi.cloud.allowDropIn(false);
    await fireEvent.press(screen.getByRole('switch', SETTING));
    // The devices read again after the refusal bring the device without its setting.
    await waitFor(() => {
      expect(screen.queryByRole('switch', SETTING)).toBeNull();
      expect(screen.getByText('Drop In is no longer available on Bi.', UNMARKED)).toBeOnTheScreen();
    });
    expect(screen.getByRole('header', { name: 'Drop In' })).toBeOnTheScreen();
  });

  test('that a device which answered nothing in time is followed: the page reads it a while', async () => {
    const bi = await withBi();
    const gateway: CloudResponse = { status: 504, headers: {}, body: new Uint8Array() };
    const { reads, transport } = answering(bi, gateway);
    jest.useFakeTimers();
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(await screen.findByText(TIMEOUT, UNMARKED)).toBeOnTheScreen();
    // The read after the answer has settled; then the change reaches the device late, which
    // reports it.
    await advance(500);
    bi.cloud.reportDropIn(bi.robot.key, { on: true });
    const before = reads.count;
    await advance(2 * POLL);
    expect(reads.count).toBeGreaterThan(before);
    expect(screen.getByRole('switch', SETTING)).toBeChecked();
  });

  test.each([
    ['a 502', { status: 502, headers: {}, body: new Uint8Array() } as CloudResponse],
    ['no answer', 'none' as const],
  ])('that the answer did not come through, after %s', async (_, instead) => {
    const bi = await withBi();
    const { transport } = answering(bi, instead);
    await look(bi, 'linh', transport);
    await fireEvent.press(screen.getByRole('switch', SETTING));
    expect(await screen.findByText(LOST, UNMARKED)).toBeOnTheScreen();
  });
});
