// SPDX-License-Identifier: MIT
// Adding a device, as a person sees it (ADR-0013 of ai-platform): the explanation, Bluetooth, the
// code, the network, the name and "Ready", each failure in its own words; against simulated
// devices in set-up and the simulated cloud.
import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { createRef } from 'react';
import { AppState, Linking, Text, type AppStateStatus } from 'react-native';

import { MemorySecrets } from '@/src/account';
import { devicesOf, useDevices } from '@/src/devices';
import { HOMES_READ } from '@/src/homes';
import type { CloudRequest, Transport } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import type { App } from '@/src/shared/protocols';
import { newQueryClient } from '@/src/shared/queries';
import type { DeviceServer } from '@/src/setup';
import { groupCode, RadioProvider, SetupScreen } from '@/src/setup';
import { Added } from '@/src/setup/screens/done';

import { Account, signedIn } from '../account/render';
import { camera, resetCamera } from '../mocks/camera';
import {
  goOffline,
  goOnline,
  Later,
  OnCommit,
  outsideAct,
  renderScreen,
  type Opening,
} from '../render';
import {
  CANNOT_SERVE,
  failing,
  heard,
  OUTDATED,
  readAgain,
  sentBefore,
  untried,
} from '../shared/cloud/failing';
import { Robot } from '../shared/cloud/robot';
import { HOME, qrOf, scan, world } from './world';

jest.mock('expo-camera', () => jest.requireActual('../mocks/camera'));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

jest.setTimeout(60_000);

// The exchange's scrypt takes a while: each step after the code is waited for this long.
const LONG = { timeout: 20_000 };
const CONTINUE = { name: 'Continue' };
/** What "Ready" says of a device that did not come online in time. */
const LATE =
  'Robot is not online yet. Check that it is on, and within reach of its Wi-Fi network. Its page shows when it comes online.';
// MF2 isolates each value it places in a text (Unicode's FSI and PDI): the texts that hold one
// are read without them, and a button's name with them.
const FSI = String.fromCodePoint(0x2068);
const PDI = String.fromCodePoint(0x2069);
const UNMARKED = { normalizer: (text: string) => text.split(FSI).join('').split(PDI).join('') };
const isolated = (value: string) => FSI + value + PDI;
/** The late notice, as a screen reader says it. */
const LATE_NOTICE = { name: isolated('Robot') + LATE.slice('Robot'.length) };
const WAITING = 'Waiting for Robot to come online';
/** What "Ready" says of a device no longer in the home. */
const MISSING = { name: 'This device is no longer in the home.' };
/** The name of a network's row, as a screen reader says it. */
const row = (network: string, status: string) => ({
  name: `${isolated(network)}, ${isolated(status)}`,
});

type World = Awaited<ReturnType<typeof world>>;

beforeEach(() => {
  resetCamera({ granted: true, canAskAgain: true });
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
});

/** The screen "Add a device" of `made`'s home, for the person whose session `secrets` holds. */
async function open(
  made: World,
  secrets: MemorySecrets = made.secrets,
  transport: Transport = made.cloud,
  queries = newQueryClient(runtimeSettings().queries),
) {
  await renderScreen(
    <Account transport={transport} secrets={secrets} queries={queries}>
      <RadioProvider radio={made.radio}>
        <SetupScreen homeId={made.home.id} />
      </RadioProvider>
    </Account>,
  );
  await screen.findByText(/^(Add a device to|Only the home's owner)/, undefined, LONG);
}

/**
 * Time enough for the late notice: the deadline, then a read of the devices that ends after it.
 * The reads come every `online_poll` seconds, one of them perhaps at the deadline itself, and
 * TanStack Query tells of a read on a timer of its own: two polls hold a read after the deadline
 * that the page has heard of.
 */
function pastDeadline() {
  const { online_timeout, online_poll } = runtimeSettings().setup;
  return (online_timeout + 2 * online_poll) * 1000;
}

/** A device that reaches the cloud only on `arrive`, as if its network were slow. */
function arriving() {
  const later: { cloud?: DeviceServer; arrive?: () => void; reach: () => DeviceServer } = {
    reach: () => ({
      connectDevice: (key, hello, session, registration) => {
        later.arrive = () => later.cloud?.connectDevice(key, hello, session, registration);
        return 'hello';
      },
      disconnectDevice: (key) => later.cloud?.disconnectDevice(key),
      reportUpdate: (key, update) => later.cloud?.reportUpdate(key, update),
      reportDropIn: (key, dropIn) => later.cloud?.reportDropIn(key, dropIn),
      reportAllowedClasses: (key, classes) => later.cloud?.reportAllowedClasses(key, classes),
      reportSetup: (key, setup) => later.cloud?.reportSetup(key, setup),
      endConversation: (key, conversation, reason) =>
        later.cloud?.endConversation(key, conversation, reason),
      channelFile: (channel) => later.cloud?.channelFile(channel),
      publishChannel: (file) => later.cloud?.publishChannel(file),
      setLowest: (kind, model, software) => later.cloud?.setLowest(kind, model, software),
    }),
  };
  return later;
}

/** Until the cache's list of the home's devices holds `made`'s device. */
async function listed(queries: ReturnType<typeof untried>, made: World) {
  const id = made.devices[0].id.toLowerCase();
  await waitFor(() =>
    expect(
      queries.getQueryData<App.Device[]>(devicesOf(made.home.id))?.some((each) => each.id === id),
    ).toBe(true),
  );
}

/** Past the explanation and Bluetooth, to the camera. */
async function toCamera() {
  await fireEvent.press(await screen.findByRole('button', CONTINUE));
  await waitFor(() => expect(camera.report).toBeDefined());
}

/** The camera sees `text`. */
async function show(text: string) {
  await act(async () => camera.report?.({ type: 'qr', data: text }));
}

async function type(testID: string, text: string) {
  await fireEvent.changeText(screen.getByTestId(testID), text);
}

/** `made`, with its device opened to set-up and on to the device's networks. */
async function toNetworks(made: World) {
  await open(made);
  await toCamera();
  await show(qrOf(made.devices[0]));
  await screen.findByText('Choose a Wi-Fi network for the device', undefined, LONG);
}

/** `cloud`, which keeps each request it is sent in `sent`. */
function recording(cloud: Transport, sent: CloudRequest[]): Transport {
  return {
    send: async (request: CloudRequest) => {
      sent.push(request);
      return cloud.send(request);
    },
  };
}

/** A cloud that cannot serve the first challenge it is asked for. */
function failingOnce(cloud: Transport): Transport {
  let failed = false;
  return {
    send: async (request: CloudRequest) => {
      if (!failed && request.target.endsWith('/device-challenges')) {
        failed = true;
        return { status: 503, headers: {}, body: new Uint8Array() };
      }
      return cloud.send(request);
    },
  };
}

describe('adding a device', () => {
  test('by its QR code: the network, its password, the name, then ready', async () => {
    const made = await world({ radio: { state: 'ask' } });
    const [device] = made.devices;
    await open(made);
    expect(
      await screen.findByRole('header', { name: `Add a device to ${isolated('Nhà Linh')}` }),
    ).toBeTruthy();
    expect(made.radio.asked).toBe(0);
    await toCamera();
    expect(made.radio.asked).toBe(1);

    await show(qrOf(device));
    const secured = await screen.findByRole('button', row('Nhà Linh', 'Secured'), LONG);
    expect(screen.getByRole('button', row('Quán cà phê', 'Open'))).toBeOnTheScreen();
    expect(
      screen.getByRole('button', row('Văn phòng', 'Cannot be used for set-up')),
    ).toBeDisabled();
    // Hidden networks are not listed: they have their own row.
    expect(screen.queryByRole('button', { name: /Ẩn/ })).toBeNull();
    await fireEvent.press(secured);
    expect(await screen.findByText('Password for Nhà Linh', UNMARKED)).toBeOnTheScreen();

    // Too short for WPA2: said before the device is asked.
    await type('setup-password', 'sai');
    await fireEvent.press(screen.getByRole('button', { name: 'Join' }));
    expect(
      screen.getByText('Type 8 to 63 characters, or 64 hexadecimal digits.'),
    ).toBeOnTheScreen();

    expect(screen.getByTestId('setup-password').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show the password' }));
    expect(screen.getByTestId('setup-password').props.secureTextEntry).toBeFalsy();
    expect(screen.getByRole('button', { name: 'Hide the password' })).toBeOnTheScreen();

    await type('setup-password', 'sai mật khẩu');
    await fireEvent.press(screen.getByRole('button', { name: 'Join' }));
    expect(
      await screen.findByText('The network refused the password. Check it, then try again.'),
    ).toBeOnTheScreen();

    await type('setup-password', 'mật khẩu nhà');
    await fireEvent.press(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    expect(
      screen.getByText(
        'It is in Nhà Linh now, under the name that everyone in the home sees.',
        UNMARKED,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('setup-name').props.value).toBe('Robot');

    await type('setup-name', '  Bé Na ');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByRole('header', { name: `${isolated('Bé Na')} is ready` }),
    ).toBeTruthy();
    expect(screen.getByText('Bé Na is online in the home.', UNMARKED)).toBeOnTheScreen();
    const { devices } = await made.api.devices(made.home.id);
    expect(devices.map((each) => each.name)).toEqual(['Bé Na']);

    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(router.replace).toHaveBeenCalledWith(
      `/homes/${made.home.id}/devices/${device.id.toLowerCase()}`,
    );
  });

  test('by its typed code, beside which a device shows its discriminator', async () => {
    const made = await world({ devices: [{}, { joined: 'Quán cà phê' }] });
    const [, device] = made.devices;
    await open(made);
    await toCamera();
    await fireEvent.press(screen.getByRole('button', { name: 'Type the code instead' }));

    await type('setup-code', '1234');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(screen.getByText('Type the 8 digits that the device shows.')).toBeOnTheScreen();

    await type('setup-code', groupCode(device.secret.code));
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByText(
        'Several devices nearby are in set-up. To find this one, type the 4 characters shown beside its code.',
      ),
    ).toBeOnTheScreen();

    await type('setup-discriminator', 'G');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(screen.getByText('Type the 4 characters shown beside the code.')).toBeOnTheScreen();

    await type('setup-discriminator', device.secret.discriminator.toLowerCase());
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    // On a network that reaches the Internet already: no network to choose.
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();

    await type('setup-name', ' ');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    await type('setup-name', '\ufe0fBé Na');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      screen.getByText('This name contains hidden characters. Type it instead of pasting it.'),
    ).toBeOnTheScreen();
    // Too long without the selector too: the length is the fault to mend.
    await type('setup-name', `\ufe0f${'B'.repeat(101)}`);
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();

    // Renamed meanwhile, on another phone: said so, and what the person typed is sent again.
    const id = device.id.toLowerCase();
    const added = await made.api.device(made.home.id, id);
    await made.api.updateDevice(made.home.id, id, { name: 'Bi' }, added.etag!);
    await type('setup-name', 'Bé Na');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByText(
        'Someone renamed this device meanwhile. Continue to give it the name you typed, or change it first.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByDisplayValue('Bé Na')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByRole('header', { name: `${isolated('Bé Na')} is ready` }),
    ).toBeTruthy();
  });

  test('the name unchanged is accepted with one tap', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', device: { name: 'Bé Na' } }] });
    const sent: CloudRequest[] = [];
    await open(made, made.secrets, recording(made.cloud, sent));
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByRole('header', { name: `${isolated('Bé Na')} is ready` }),
    ).toBeTruthy();
    // The name it was registered with is its own already: nothing is renamed (ADR-0013, 3).
    expect(sent.filter((request) => request.method === 'PATCH')).toEqual([]);
  });

  test('a network that hides its name', async () => {
    const made = await world();
    await toNetworks(made);
    await fireEvent.press(screen.getByRole('button', { name: 'Other network…' }));
    expect(await screen.findByRole('header', { name: 'Other network' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Join' }));
    expect(
      screen.getByText(
        "Type the network's name: up to 32 characters, fewer with accents or symbols.",
      ),
    ).toBeOnTheScreen();

    await type('setup-hidden-name', 'ẩn');
    await fireEvent.press(screen.getByRole('radio', { name: 'WPA3 Personal' }));
    await type('setup-password', 'bí mật');
    await fireEvent.press(screen.getByRole('button', { name: 'Join' }));
    expect(
      await screen.findByText(
        'The device found no network by that name. Check the name, in which capitals count, and the security. Or make the network visible for a while, and choose it in the list.',
      ),
    ).toBeOnTheScreen();
    // The name and the security stay, to be corrected; the password is typed again.
    expect(screen.getByTestId('setup-hidden-name').props.value).toBe('ẩn');
    expect(screen.getByTestId('setup-password').props.value).toBe('');
    expect(screen.getByRole('radio', { name: 'WPA3 Personal' })).toBeChecked();
    await type('setup-hidden-name', 'Ẩn');
    await type('setup-password', 'bí mật');
    await fireEvent.press(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
  });

  test("networks' names as every side shows a value, and one of which nothing shows", async () => {
    const made = await world({
      devices: [
        {
          networks: [
            {
              ssid: 'Nhà\u2069\u202e Linh',
              security: 'wpa2',
              signal: 80,
              password: 'mật khẩu nhà',
            },
            { ssid: '\u200b', security: 'wpa2', signal: 45, password: 'mật khẩu nhà' },
          ],
        },
      ],
    });
    await toNetworks(made);
    // Shown alone in its row, and isolated in what a screen reader says of it.
    expect(screen.getByText('Nhà Linh')).toBeOnTheScreen();
    expect(screen.getByRole('button', row('Nhà Linh', 'Secured'))).toBeOnTheScreen();
    const unseen = 'Network without a visible name';
    expect(screen.getByText(unseen)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', row(unseen, 'Secured')));
    expect(await screen.findByRole('header', { name: 'Password for this network' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to the networks' }));
    await fireEvent.press(await screen.findByRole('button', row('Nhà Linh', 'Secured')));
    expect(await screen.findByText('Password for Nhà Linh', UNMARKED)).toBeOnTheScreen();
  });

  test('back to the networks, and a look again', async () => {
    const made = await world();
    await toNetworks(made);
    await fireEvent.press(screen.getByRole('button', { name: 'Other network…' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Back to the networks' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Look again' }));
    expect(await screen.findByRole('button', row('Quán cà phê', 'Open'), LONG)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', row('Quán cà phê', 'Open')));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
  });

  test('one of the home, given another network', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê' }] });
    const [device] = made.devices;
    await scan(made.start().flow, device);
    device.openSetUp();
    await toNetworks(made);
    await fireEvent.press(screen.getByRole('button', row('Quán cà phê', 'Saved')));
    expect(await screen.findByRole('header', { name: 'New network' }, LONG)).toBeTruthy();
    expect(
      screen.getByText(
        'The device is joining Quán cà phê, and is back online in its home in a moment.',
        UNMARKED,
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(router.replace).toHaveBeenCalledWith(
      `/homes/${made.home.id}/devices/${device.id.toLowerCase()}`,
    );
  });

  test('one of the home, given another network of which nothing shows: told so without it', async () => {
    const unseen = { ssid: '\u200b', security: 'open' as const, signal: 50 };
    const made = await world({ devices: [{ joined: unseen.ssid, networks: [unseen] }] });
    const [device] = made.devices;
    await scan(made.start().flow, device);
    device.openSetUp();
    await toNetworks(made);
    await fireEvent.press(
      screen.getByRole('button', row('Network without a visible name', 'Saved')),
    );
    expect(await screen.findByRole('header', { name: 'New network' }, LONG)).toBeTruthy();
    expect(
      screen.getByText(
        'The device is joining its new network, and is back online in its home in a moment.',
      ),
    ).toBeOnTheScreen();
  });

  test('a device that comes online a moment later: ready, once the devices are read again', async () => {
    const later = arriving();
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: later.reach }] });
    later.cloud = made.cloud;
    await open(made);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText('Waiting for Robot to come online', UNMARKED)).toBeOnTheScreen();
    later.arrive?.();
    await act(async () => {
      jest.advanceTimersByTime(runtimeSettings().setup.online_poll * 1000);
    });
    expect(await screen.findByText('Robot is online in the home.', UNMARKED)).toBeOnTheScreen();
  });

  test('a device that does not come online: said, after a while, and its page', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const [device] = made.devices;
    await open(made);
    await toCamera();
    await show(qrOf(device));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText('Waiting for Robot to come online', UNMARKED)).toBeOnTheScreen();
    expect(screen.queryByText(LATE, UNMARKED)).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(pastDeadline());
    });
    expect(screen.getByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Open its page' }));
    expect(router.replace).toHaveBeenCalledWith(
      `/homes/${made.home.id}/devices/${device.id.toLowerCase()}`,
    );
  });
});

// Since the app API 1.18 the members add devices, as the owner (ai-platform ADR-0028).
// The app API 1.19 and set-up 2.3: set-up opened from a device's page, to give it another network.
describe('another network, for a device chosen on its page', () => {
  /** Linh's robot, added to her home, then in set-up again, as the cloud opens it; the screen
   * that its page opens, for it; and its set-up, as its page under the screen shows it, which
   * `leave` leaves alone, as the stack takes the screen away. */
  async function chosen(queries = newQueryClient(runtimeSettings().queries)) {
    const made = await world({ devices: [{ joined: 'Quán cà phê' }, {}] });
    const [device] = made.devices;
    await scan(made.start().flow, device);
    const id = device.id.toLowerCase();
    await made.api.openSetup(made.home.id, id);
    const cloud = failing(made.cloud);
    const tree = (setUp: boolean) => (
      <Account transport={cloud.transport} secrets={made.secrets} queries={queries}>
        <RadioProvider radio={made.radio}>
          {setUp && <SetupScreen homeId={made.home.id} deviceId={id} />}
        </RadioProvider>
        <SetupShown homeId={made.home.id} deviceId={id} />
      </Account>
    );
    await renderScreen(tree(true));
    const title = `A new Wi-Fi network for ${isolated('Robot')}`;
    expect(await screen.findByRole('header', { name: title }, LONG)).toBeOnTheScreen();
    const leave = () => screen.rerender(tree(false));
    return {
      made,
      device,
      cloud,
      queries,
      title,
      leave,
      page: `/homes/${made.home.id}/devices/${id}`,
    };
  }

  /** The device's set-up, as its page shows it from the home's devices. */
  function SetupShown({ homeId, deviceId }: { homeId: string; deviceId: string }) {
    const device = useDevices(homeId).data?.find((each) => each.id === deviceId);
    if (device === undefined) return null;
    return <Text>{device.setup?.open === true ? 'Set-up open' : 'Set-up closed'}</Text>;
  }

  test.each(['homes', 'devices'] as const)(
    'a read of the %s that fails: it stays, under the notice',
    async (read) => {
      const { cloud, queries, title } = await chosen(untried());
      cloud.down.add(read);
      await readAgain(queries);
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      expect(screen.getByRole('header', { name: title })).toBeOnTheScreen();
    },
  );

  // A link may name a device that the home does not have, or no longer has.
  test('for a device that the home does not have, under no name', async () => {
    const made = await world({ devices: [{}] });
    await renderScreen(
      <Account transport={made.cloud} secrets={made.secrets}>
        <RadioProvider radio={made.radio}>
          <SetupScreen homeId={made.home.id} deviceId="8f0d1f43-5a52-4f3a-9a3e-7f4c0a6d2b11" />
        </RadioProvider>
      </Account>,
    );
    const title = 'A new Wi-Fi network for this device';
    expect(await screen.findByRole('header', { name: title }, LONG)).toBeOnTheScreen();
  });

  test('under its name: its code, its networks, and Done back to its page', async () => {
    const { made, device, page } = await chosen();
    expect(
      screen.getByText(
        'Keep this phone close to the device. Once set-up is open on it, its screen shows a QR code for set-up.',
      ),
    ).toBeOnTheScreen();
    await toCamera();
    await show(qrOf(device));
    await fireEvent.press(await screen.findByRole('button', row('Quán cà phê', 'Saved'), LONG));
    expect(await screen.findByRole('header', { name: 'New network' }, LONG)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
    // Opened with nothing below it: its page.
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(router.replace).toHaveBeenCalledWith(page);
    expect(made.devices[1].bound).toBe(false);
  });

  // The app API's setup-open.json: once the device has closed set-up, the app reads it.
  test('left on its new network: its page reads it again, set-up closed', async () => {
    const { device, cloud, leave } = await chosen();
    expect(screen.getByText('Set-up open')).toBeOnTheScreen();
    await toCamera();
    await show(qrOf(device));
    await fireEvent.press(await screen.findByRole('button', row('Quán cà phê', 'Saved'), LONG));
    expect(await screen.findByRole('header', { name: 'New network' }, LONG)).toBeTruthy();
    const read = cloud.reads('devices');
    expect(screen.getByText('Set-up open')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await leave();
    expect(await screen.findByText('Set-up closed')).toBeOnTheScreen();
    expect(cloud.reads('devices')).toBe(read + 1);
  });

  test("another device's code: said, that device left in set-up, and the code asked for again", async () => {
    const { made } = await chosen();
    const other = made.devices[1];
    await toCamera();
    await show(qrOf(other));
    expect(
      await screen.findByText(
        'That code belongs to another device. Scan or type the code on the device whose network you are changing.',
        undefined,
        LONG,
      ),
    ).toBeOnTheScreen();
    await waitFor(() => expect(other.advertising).toBe(true));
    expect(other.bound).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(camera.report).toBeDefined());
  });

  test('closing after a failure with no way on goes back to its page', async () => {
    const { page } = await chosen();
    await toCamera();
    await show('setup:99:1A2B:12345678');
    // Opened with nothing below it.
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    await fireEvent.press(await screen.findByRole('button', { name: 'Close' }));
    expect(router.replace).toHaveBeenCalledWith(page);
  });
});

test('a member adds a device, as the owner', async () => {
  const made = await world();
  const minh = await signedIn('Minh', made.cloud);
  const { code } = await made.api.createInvitation(made.home.id);
  await minh.api.acceptInvitation(code);
  await open(made, minh.secrets);
  expect(await screen.findByRole('button', CONTINUE)).toBeOnTheScreen();
});

describe('Bluetooth', () => {
  test('refused: the way to the settings, and on once the person comes back', async () => {
    const listeners: ((status: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      listeners.push(listener);
      return { remove: () => undefined };
    });
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    const made = await world({ radio: { state: 'ask', answer: 'blocked' } });
    await open(made);
    await fireEvent.press(await screen.findByRole('button', CONTINUE));
    expect(
      await screen.findByText(
        "Bluetooth is turned off for the app, which needs it to find the device. You can turn it on in the phone's settings.",
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Open settings' }));
    expect(settings).toHaveBeenCalledTimes(1);

    made.radio.current = 'ready';
    await act(async () => listeners.forEach((listener) => listener('background')));
    expect(screen.queryByRole('button', { name: 'Type the code instead' })).toBeNull();
    await act(async () => listeners.forEach((listener) => listener('active')));
    expect(await screen.findByRole('button', { name: 'Type the code instead' })).toBeOnTheScreen();
  });

  test('off: turned on, and tried again', async () => {
    const made = await world({ radio: { state: 'off' } });
    await open(made);
    await fireEvent.press(await screen.findByRole('button', CONTINUE));
    expect(
      await screen.findByText('Bluetooth is off. Turn it on, then try again.'),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open location settings' })).toBeNull();
    made.radio.current = 'ready';
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Type the code instead' })).toBeOnTheScreen();
  });

  test('Location off, before Android 12: its settings opened, and tried again', async () => {
    const intent = jest.spyOn(Linking, 'sendIntent').mockResolvedValue();
    const made = await world({ radio: { state: 'location' } });
    await open(made);
    await fireEvent.press(await screen.findByRole('button', CONTINUE));
    expect(
      await screen.findByText(
        'Location is off. This phone finds Bluetooth devices only while Location is on: turn it on, then try again.',
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Open location settings' }));
    expect(intent).toHaveBeenCalledWith('android.settings.LOCATION_SOURCE_SETTINGS');
    made.radio.current = 'ready';
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Type the code instead' })).toBeOnTheScreen();
  });

  test('Location off, on a phone without its page of the settings: nothing thrown', async () => {
    jest.spyOn(Linking, 'sendIntent').mockRejectedValue(new Error('no such page'));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const made = await world({ radio: { state: 'location' } });
      await open(made);
      await fireEvent.press(await screen.findByRole('button', CONTINUE));
      await fireEvent.press(await screen.findByRole('button', { name: 'Open location settings' }));
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('when something goes wrong', () => {
  test('a wrong code: said, and the new one asked for', async () => {
    const made = await world();
    const [device] = made.devices;
    await open(made);
    await toCamera();
    await fireEvent.press(screen.getByRole('button', { name: 'Type the code instead' }));
    await type('setup-code', device.secret.code === '00000000' ? '11111111' : '00000000');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByText(
        'That code was not the right one, and the device shows a new one now. Scan or type the new code.',
        undefined,
        LONG,
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    // Back to the camera, which reads the new code.
    await waitFor(() => expect(camera.report).toBeDefined());
    await fireEvent.press(screen.getByRole('button', { name: 'Type the code instead' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Scan the QR code instead' }));
    await waitFor(() => expect(camera.report).toBeDefined());
  });

  test('a QR code that is no set-up code, then one of a newer app', async () => {
    const made = await world();
    await open(made);
    await toCamera();
    await show('https://example.com/menu');
    expect(screen.getByText("This QR code is not a device's set-up code.")).toBeOnTheScreen();
    await show('setup:99:1A2B:12345678');
    expect(
      await screen.findByText(
        'This device needs a newer version of the app. Update the app, then try again.',
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    // Opened by a link, with nothing below it: the home.
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith(`/homes/${made.home.id}`);
  });

  test("the cloud's failures in the cloud's words, and trying again", async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê' }] });
    await open(made, made.secrets, failingOnce(made.cloud));
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(
      await screen.findByText('The cloud cannot serve just now. Try again later.', undefined, LONG),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
  });

  test('a device in another home', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê' }] });
    const minh = await signedIn('Minh', made.cloud);
    const home = await minh.api.createHome({ ...HOME, name: 'Nhà Minh' });
    await scan(made.start({ api: minh.api, home }).flow, made.devices[0]);
    made.devices[0].openSetUp();
    await open(made);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(
      await screen.findByText(
        'This device is in another home. Someone there must remove it from that home, or the device must be reset, before it can join this one.',
        undefined,
        LONG,
      ),
    ).toBeOnTheScreen();
  });

  test('leaving the screen ends the session, and the device stays in set-up', async () => {
    const made = await world();
    await toNetworks(made);
    expect(made.devices[0].advertising).toBe(false);
    await screen.unmount();
    await waitFor(() => expect(made.devices[0].advertising).toBe(true));
  });

  test('a read of the homes that fails in the background keeps the session', async () => {
    const made = await world();
    const failing = { homes: false };
    const transport: Transport = {
      send: async (request: CloudRequest) =>
        failing.homes && request.method === 'GET' && /\/homes(\?|$)/.test(request.target)
          ? { status: 503, headers: {}, body: new Uint8Array() }
          : made.cloud.send(request),
    };
    const queries = newQueryClient(runtimeSettings().queries);
    await open(made, made.secrets, transport, queries);
    await toCamera();
    await show(qrOf(made.devices[0]));
    await screen.findByText('Choose a Wi-Fi network for the device', undefined, LONG);

    // The person comes back to the app, which reads the homes again, and the cloud cannot answer.
    failing.homes = true;
    await act(async () => {
      await queries.invalidateQueries();
    });
    expect(queries.getQueryState(['homes'])?.status).toBe('error');
    expect(screen.getByText('Choose a Wi-Fi network for the device')).toBeOnTheScreen();
    expect(made.devices[0].advertising).toBe(false);
    failing.homes = false;
    await fireEvent.press(screen.getByRole('button', row('Quán cà phê', 'Open')));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
  });

  test('a read of the homes that fails, on the explanation: it stays, under the notice', async () => {
    const made = await world();
    const cloud = failing(made.cloud);
    const queries = untried();
    await open(made, made.secrets, cloud.transport, queries);
    cloud.down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByText(/^Add a device to/)).toBeOnTheScreen();
  });

  test.each(['homes', 'devices'] as const)(
    'a read of the %s that fails, on the name and "Ready": they stay, under the notice',
    async (read) => {
      const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
      const cloud = failing(made.cloud);
      const queries = untried();
      await open(made, made.secrets, cloud.transport, queries);
      await toCamera();
      await show(qrOf(made.devices[0]));
      expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
      cloud.down.add(read);
      await readAgain(queries);
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      expect(screen.getByRole('header', { name: 'Name the device' })).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', CONTINUE));
      expect(
        await screen.findByText('Waiting for Robot to come online', UNMARKED),
      ).toBeOnTheScreen();
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      // A read has shown the device: why the latest failed is the notice's alone.
      await heard();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  test('"Ready" before any read of the devices: why, in place of blaming the device, and Try again', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    cloud.down.add('devices');
    await open(made, made.secrets, cloud.transport, untried());
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.getByText('Waiting for Robot to come online', UNMARKED)).toBeOnTheScreen();
    // The page reads the devices every few seconds meanwhile, and each read fails.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(runtimeSettings().setup.online_timeout * 1000);
    });
    expect(screen.queryByText(LATE, UNMARKED)).toBeNull();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    // Try again, while the read is under way: busy. The held read is let go in a timer.
    jest.useRealTimers();
    cloud.down.clear();
    cloud.held.add('devices');
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeBusy());
    await cloud.release();
    await waitFor(() => expect(screen.queryByText(CANNOT_SERVE)).toBeNull());
    // Read, the devices say the device is not online: now it is to blame.
    expect(screen.getByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });

  test('"Ready" over a list read before the device was added: why, in place, not that the device is late', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    const queries = untried();
    // The home's devices as its page left them before "Add a device": none yet.
    queries.setQueryData(devicesOf(made.home.id), []);
    cloud.down.add('devices');
    await open(made, made.secrets, cloud.transport, queries);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    // Said once: in place, not again above the page.
    expect(screen.queryByText(OUTDATED)).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(runtimeSettings().setup.online_timeout * 1000);
    });
    expect(screen.queryByText(LATE, UNMARKED)).toBeNull();
    expect(screen.getByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    jest.useRealTimers();
    // Its Try again is faint while the phone is offline, as every page's is.
    await goOffline();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
    cloud.down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(CANNOT_SERVE)).toBeNull());
    expect(screen.getByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });

  test('"Ready" while the phone is offline, the devices never read: the device is not blamed', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    cloud.down.add('devices');
    await open(made, made.secrets, cloud.transport, untried());
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    // TanStack Query holds the reads while the phone is offline, and records no failure.
    await act(async () => onlineManager.setOnline(false));
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText('Waiting for Robot to come online', UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(runtimeSettings().setup.online_timeout * 1000);
    });
    expect(screen.queryByText(LATE, UNMARKED)).toBeNull();
    // Online again, a read shows the device, not online: now it is late.
    jest.useRealTimers();
    cloud.down.clear();
    await act(async () => onlineManager.setOnline(true));
    expect(await screen.findByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });
});

/** What reads a home's devices beside set-up, as the home's page under it does. */
function Devices({ homeId }: { homeId: string }) {
  useDevices(homeId);
  return null;
}

describe('"Ready", from reads since the device was added', () => {
  test('offline, once the name page has read the device: late only once a read after the deadline shows it', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    const queries = untried();
    await open(made, made.secrets, cloud.transport, queries);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    await listed(queries, made);
    // TanStack Query holds the reads while the phone is offline: the device may come online
    // meanwhile, and only the phone cannot tell.
    await act(async () => onlineManager.setOnline(false));
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(pastDeadline());
    });
    expect(screen.queryByRole('alert')).toBeNull();
    // Online again, a read shows the device, still offline: now it is late.
    jest.useRealTimers();
    await act(async () => onlineManager.setOnline(true));
    expect(await screen.findByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });

  test('offline as reads since showed it, then failing before the deadline: late only once read after it', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    await open(made, made.secrets, cloud.transport, untried());
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
    // Reads since "Ready" opened show the device offline; then the cloud fails, before the
    // deadline: those reads ended before it, and tell nothing of the device then.
    const poll = runtimeSettings().setup.online_poll * 1000;
    const before = cloud.reads('devices');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2 * poll);
    });
    expect(cloud.reads('devices')).toBeGreaterThan(before);
    cloud.down.add('devices');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(pastDeadline());
    });
    expect(screen.queryByRole('alert', LATE_NOTICE)).toBeNull();
    expect(screen.getByText(WAITING, UNMARKED)).toBeOnTheScreen();
    // The cloud back, a read shows the device still offline: now it is late.
    cloud.down.clear();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2 * poll);
    });
    expect(screen.getByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });

  test('offline at the deadline, the app in the background since: late from the read the deadline sent', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    await open(made, made.secrets, cloud.transport, untried());
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    const { online_poll, online_timeout } = runtimeSettings().setup;
    const deadline = Date.now() + online_timeout * 1000;
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(deadline - Date.now() - 500);
    });
    // In the background, TanStack Query polls no more: the read that the deadline sends is the
    // only one after it, and it counts, even if it ends before the page renders the deadline
    // passed, as within `act`, which renders at its end.
    await act(async () => focusManager.setFocused(false));
    const before = cloud.reads('devices');
    for (let poll = 0; poll < 2; poll += 1) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(online_poll * 1000);
      });
    }
    expect(cloud.reads('devices')).toBe(before + 1);
    expect(screen.getByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });

  // TanStack Query drops a read under way for a read again only in a query with data: with none
  // yet, the deadline has to drop it itself.
  test.each([
    ['over the list the name page read', false],
    ['with no list read yet', true],
  ])(
    'a read sent before the deadline, heard after it, the device online meanwhile, %s: online, not late',
    async (_, unread) => {
      const later = arriving();
      const made = await world({ devices: [{ joined: 'Quán cà phê', reach: later.reach }] });
      later.cloud = made.cloud;
      const failed = failing(made.cloud);
      if (unread) failed.down.add('devices');
      const cloud = sentBefore(failed.transport, { keeping: false });
      const queries = untried();
      await open(made, made.secrets, cloud.transport, queries);
      await toCamera();
      await show(qrOf(made.devices[0]));
      expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
      jest.useFakeTimers();
      const { online_poll, online_timeout } = runtimeSettings().setup;
      const deadline = Date.now() + online_timeout * 1000;
      await fireEvent.press(screen.getByRole('button', CONTINUE));
      expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(deadline - Date.now() - (online_poll * 1000 + 500));
      });
      expect(queries.getQueryData(devicesOf(made.home.id)) === undefined).toBe(unread);
      // The last read before the deadline is answered as the device was when it was sent, offline,
      // and heard only after the deadline; the device comes online meanwhile.
      failed.down.clear();
      cloud.state.keeping = true;
      for (let step = 0; cloud.kept() === 0 && step < 2 * online_poll * 20; step += 1) {
        await act(async () => {
          await jest.advanceTimersByTimeAsync(50);
        });
      }
      cloud.state.keeping = false;
      expect(cloud.kept()).toBe(1);
      expect(Date.now()).toBeLessThan(deadline);
      later.arrive?.();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(deadline - Date.now() + 1000);
      });
      jest.useRealTimers();
      await cloud.deliver();
      expect(screen.queryByRole('alert', LATE_NOTICE)).toBeNull();
      expect(await screen.findByText('Robot is online in the home.', UNMARKED)).toBeOnTheScreen();
      expect(screen.queryByRole('alert', LATE_NOTICE)).toBeNull();
    },
  );

  test('offline before any read since, over a list from before without the device: neither late nor gone', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    const queries = untried();
    // The home's devices as its page left them before "Add a device": none yet, and no failure.
    queries.setQueryData(devicesOf(made.home.id), []);
    await open(made, made.secrets, cloud.transport, queries);
    await toCamera();
    await act(async () => onlineManager.setOnline(false));
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(pastDeadline());
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(WAITING, UNMARKED)).toBeOnTheScreen();
    jest.useRealTimers();
    await act(async () => onlineManager.setOnline(true));
    expect(await screen.findByRole('alert', LATE_NOTICE)).toBeOnTheScreen();
  });

  test.each([false, true])(
    'a device set up again, which the list from before shows online: %s; every read since fails',
    async (connected) => {
      const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
      // An earlier set-up registered it in the home; it lost its state, and offers set-up again.
      await scan(made.start().flow, made.devices[0]);
      const before = (await made.api.devices(made.home.id)).devices.map((each) => ({
        ...each,
        connected,
      }));
      made.devices[0].openSetUp();
      const cloud = failing(made.cloud);
      const queries = untried();
      queries.setQueryData(devicesOf(made.home.id), before);
      cloud.down.add('devices');
      await open(made, made.secrets, cloud.transport, queries);
      await toCamera();
      await show(qrOf(made.devices[0]));
      expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
      jest.useFakeTimers();
      await fireEvent.press(screen.getByRole('button', CONTINUE));
      expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
      expect(screen.getByText(WAITING, UNMARKED)).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(pastDeadline());
      });
      // Neither ready nor late from the list read before: why, alone.
      expect(screen.queryByText(/is ready$/, UNMARKED)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    },
  );

  test('a device removed meanwhile, by someone else: said, and the way back to the home', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    const queries = untried();
    await open(made, made.secrets, cloud.transport, queries);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    await listed(queries, made);
    await made.api.removeDevice(made.home.id, made.devices[0].id.toLowerCase());
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    // Past the setting's deadline too: gone, not late.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(pastDeadline());
    });
    expect(screen.getByRole('alert', MISSING)).toBeOnTheScreen();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText(WAITING, UNMARKED)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open its page' })).toBeNull();
    jest.useRealTimers();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(router.back).toHaveBeenCalled();
  });

  test('a device removed once online, after a rename that said so: gone, not ready', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê' }] });
    const queries = untried();
    await open(made, made.secrets, made.cloud, queries);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    // The device reaches the cloud: the rename's answer says that it is online.
    await waitFor(async () =>
      expect((await made.api.devices(made.home.id)).devices[0]?.connected).toBe(true),
    );
    await type('setup-name', 'Bé Na');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(
      await screen.findByRole('header', { name: `${isolated('Bé Na')} is ready` }),
    ).toBeTruthy();
    await made.api.removeDevice(made.home.id, made.devices[0].id.toLowerCase());
    await readAgain(queries);
    expect(await screen.findByRole('alert', MISSING)).toBeOnTheScreen();
    expect(screen.queryByText(/is ready$/, UNMARKED)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  test('a rename over a list from before, which reads fail to bring up to date: why, not gone', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    const queries = untried();
    queries.setQueryData(devicesOf(made.home.id), []);
    cloud.down.add('devices');
    await open(made, made.secrets, cloud.transport, queries);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    await type('setup-name', 'Robot of the kitchen');
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    await heard();
    expect(screen.queryByRole('alert', MISSING)).toBeNull();
    expect(
      screen.getByText('Waiting for Robot of the kitchen to come online', UNMARKED),
    ).toBeOnTheScreen();
  });

  test("before a read since: the homes' failure in the notice, and each failure said once", async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = failing(made.cloud);
    const queries = untried();
    queries.setQueryData(devicesOf(made.home.id), []);
    await open(made, made.secrets, cloud.transport, queries);
    await toCamera();
    // The devices' read since the device was added stays under way.
    cloud.held.add('devices');
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
    cloud.down.add('homes');
    await act(async () => {
      await queries.refetchQueries(HOMES_READ);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    // The devices cannot be read either: why, once, in place.
    cloud.down.add('devices');
    await cloud.release();
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.getAllByText(CANNOT_SERVE)).toHaveLength(1);
    expect(screen.queryByRole('status', { name: OUTDATED })).toBeNull();
  });

  test('a read under way as the device is added, which began before: neither its list nor gone', async () => {
    const made = await world({ devices: [{ joined: 'Quán cà phê', reach: () => undefined }] });
    const cloud = sentBefore(made.cloud);
    // The home's page, under set-up, reads the home's devices: none yet.
    await renderScreen(
      <Account transport={cloud.transport} secrets={made.secrets} queries={untried()}>
        <RadioProvider radio={made.radio}>
          <Devices homeId={made.home.id} />
          <SetupScreen homeId={made.home.id} />
        </RadioProvider>
      </Account>,
    );
    await screen.findByText(/^Add a device to/, undefined, LONG);
    await toCamera();
    await show(qrOf(made.devices[0]));
    expect(await screen.findByRole('header', { name: 'Name the device' }, LONG)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', CONTINUE));
    expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
    await cloud.deliver();
    expect(screen.queryByRole('alert', MISSING)).toBeNull();
    expect(screen.getByText(WAITING, UNMARKED)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Open its page' })).toBeOnTheScreen();
  });
});

describe('"Added", opened as a link opens a page', () => {
  test.each([
    ['over the list read a minute ago', true],
    ['over no list yet', false],
  ])(
    'a read sent before the device was added, heard before "Added" drops it, %s: never missing',
    async (_, cached) => {
      const linh = await signedIn('Linh');
      const made = await linh.api.createHome(HOME);
      const home = (await linh.api.homes()).homes.find((each) => each.id === made.id);
      if (home === undefined) throw new Error('the home made is not among the homes');
      const cloud = sentBefore(linh.cloud);
      const queries = untried();
      const key = devicesOf(made.id);
      if (cached) queries.setQueryData(key, [], { updatedAt: Date.now() - 60_000 });
      const opening = createRef<Opening>();
      await renderScreen(
        <Account transport={cloud.transport} secrets={linh.secrets} queries={queries}>
          <Later under={<Devices homeId={made.id} />} ref={opening} />
        </Account>,
      );
      await waitFor(() => expect(cloud.kept()).toBe(1));
      // The cloud registers the device while that read is under way.
      const robot = new Robot('4a4ce4bd-2853-43d8-98dc-000000000001');
      const { challenge, server } = await linh.api.createDeviceChallenge(made.id);
      const registration = robot.register(challenge, server);
      const { device } = await linh.api.registerDevice(made.id, { registration, name: 'Robot' });
      // That read is heard as React commits "Added", before its effects, which a page opened as a
      // link opens it runs in a later task.
      const heard: { status?: string } = {};
      const hear = () => {
        heard.status ??= queries.getQueryState(key)?.fetchStatus;
        cloud.hearFirst();
      };
      await outsideAct(async () => {
        opening.current?.open(
          <>
            <Added home={home} device={device} added />
            <OnCommit run={hear} />
          </>,
        );
        // "Added" has read of its own, and heard of the cache: TanStack Query tells it in a timer.
        await waitFor(() => expect(cloud.state.sent).toBeGreaterThan(1));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(heard.status).toBe('fetching');
      // "Ready", while the read that "Added" sent is under way.
      await fireEvent.press(screen.getByRole('button', CONTINUE));
      expect(screen.queryByRole('alert', MISSING)).toBeNull();
      await cloud.deliver();
      expect(await screen.findByText(WAITING, UNMARKED)).toBeOnTheScreen();
      expect(screen.queryByRole('alert', MISSING)).toBeNull();
    },
  );
});
