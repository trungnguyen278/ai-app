// SPDX-License-Identifier: MIT
// A home's devices, on the simulated cloud: the list on the home's screen, a device's page as
// each role sees it, renaming it with its ETag, and removing it, which the phone's own dialog
// confirms first and which leaves the device as it is (PROV-4).
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { createRef } from 'react';
import { Alert, type AlertButton } from 'react-native';

import type { QueryClient } from '@tanstack/react-query';

import { DeviceScreen, devicesOf, HomeDevices, useDevices } from '@/src/devices';
import { HomeScreen, PersonScreen } from '@/src/homes';
import { HOMES } from '@/src/homes/domain/keys';
import type { CloudRequest, CloudResponse, DeviceHello, Transport } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import { newQueryClient } from '@/src/shared/queries';

import { Account, signedIn, simulatedCloud } from '../account/render';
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
  OUTDATED,
  readAgain,
  sentBefore,
  untried,
} from '../shared/cloud/failing';
import { HELLO, Robot } from '../shared/cloud/robot';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
// The cloud's time stands still, so that the day a device was added reads the same every run,
// in the phone's time zone, which is UTC in the tests (jest.config.js).
const NOW = Date.parse('2026-11-03T08:10:00Z');
// Whether MF2 isolates a date depends on what the platform's Intl says of its direction, so the
// texts with one are read without the isolating marks.
const unmarked = { normalizer: (text: string) => text.replace(/[\u2066-\u2069]/g, '') };
const LAMP: DeviceHello = { kind: 'lamp', model: 'lamp-1', software: '2.0.1', link: '3.9' };
const REMOVE = 'Remove from the home';
const SAVE = 'Save the name';

/**
 * Linh's home: Linh the owner, An an admin and Minh a member. Each person's session, and a way
 * to add a device, as set-up does, named or not, and online with what its hello says, if given.
 */
async function household() {
  const linh = await signedIn(
    'Linh',
    simulatedCloud(() => NOW),
  );
  const home = await linh.api.createHome(HOME);
  const people = { an: await signedIn('An', linh.cloud), minh: await signedIn('Minh', linh.cloud) };
  for (const person of Object.values(people)) {
    const { code } = await linh.api.createInvitation(home.id);
    await person.api.acceptInvitation(code);
  }
  const member = async (name: string) =>
    (await linh.api.members(home.id)).members.find((each) => each.display_name === name)!;
  const an = await member('An');
  await linh.api.updateMember(home.id, an.id, { role: 'admin' }, an.etag);
  let robots = 0;
  return {
    home,
    cloud: linh.cloud,
    sessions: { linh: linh.secrets, an: people.an.secrets, minh: people.minh.secrets },
    api: linh.api,
    member,
    async add(name?: string, hello?: DeviceHello) {
      robots += 1;
      const robot = new Robot(`4a4ce4bd-2853-43d8-98dc-${String(robots).padStart(12, '0')}`);
      const { challenge, server } = await linh.api.createDeviceChallenge(home.id);
      const registration = robot.register(challenge, server);
      const { device } = await linh.api.registerDevice(home.id, { registration, name });
      if (hello !== undefined) linh.cloud.connectDevice(robot.key, hello);
      return device;
    },
    /** The device `id`, as the cloud has it now. */
    device: (id: string) => linh.api.device(home.id, id),
    names: async () => (await linh.api.devices(home.id)).devices.map((device) => device.name),
  };
}

type Household = Awaited<ReturnType<typeof household>>;
type Viewer = keyof Household['sessions'];

interface Looking {
  queries?: QueryClient;
  transport?: Transport;
  languages?: string[];
}

/** `viewer` looks at the home's screen, with its devices, as the routes compose it. */
async function lookAtHome(at: Household, viewer: Viewer, looking: Looking = {}) {
  await renderScreen(
    <Account
      transport={looking.transport ?? at.cloud}
      secrets={at.sessions[viewer]}
      queries={looking.queries}
    >
      <HomeScreen homeId={at.home.id} devices={(home) => <HomeDevices home={home} />} />
    </Account>,
    looking.languages,
  );
  await screen.findByRole('header', { name: /^(Devices|Thiết bị)$/ });
}

/** `viewer` looks at the page of the device `deviceId`, once it is read. */
async function look(at: Household, viewer: Viewer, deviceId: string, looking: Looking = {}) {
  await renderScreen(
    <Account
      transport={looking.transport ?? at.cloud}
      secrets={at.sessions[viewer]}
      queries={looking.queries}
    >
      <DeviceScreen homeId={at.home.id} deviceId={deviceId} />
    </Account>,
    looking.languages,
  );
  await screen.findByRole('header', { name: /^(About this device|Thông tin thiết bị)$/ });
}

/** What reads a home's devices under a device's page: the home's page, as the stack keeps it. */
function Devices({ homeId }: { homeId: string }) {
  useDevices(homeId);
  return null;
}

/** A cloud of app API 1.4, which has no renaming: its devices come without an ETag. */
class WithoutETags implements Transport {
  constructor(private readonly cloud: Transport) {}

  async send(request: CloudRequest): Promise<CloudResponse> {
    const response = await this.cloud.send(request);
    if (request.method !== 'GET' || !request.target.includes('/devices')) return response;
    const body = JSON.parse(new TextDecoder().decode(response.body)) as {
      devices: Record<string, unknown>[];
    };
    for (const device of body.devices) delete device.etag;
    return { ...response, body: new TextEncoder().encode(JSON.stringify(body)) };
  }
}

/** The cloud as the page reaches it, whose readings of the devices wait, once `hold` is set,
 *  until `release`. */
class Held implements Transport {
  hold = false;
  readonly waiting: (() => void)[] = [];

  constructor(private readonly cloud: Transport) {}

  async send(request: CloudRequest): Promise<CloudResponse> {
    if (this.hold && request.method === 'GET' && request.target.includes('/devices')) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    return this.cloud.send(request);
  }

  release() {
    this.hold = false;
    for (const send of this.waiting.splice(0)) send();
  }
}

/** The phone's dialog, as the app asked for it: its title, message and buttons. */
function dialogs() {
  return jest.spyOn(Alert, 'alert').mockImplementation(() => {});
}

function press(alert: ReturnType<typeof dialogs>, style: AlertButton['style']) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  buttons.find((button) => button.style === style)?.onPress?.();
}

// The router's stand-ins keep their calls from one test to the next unless cleared.
beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe("the home's devices", () => {
  test('each by its name, and whether it is online, leading to its page', async () => {
    const at = await household();
    await at.add('Bi', HELLO);
    await at.add('Bo');
    // A member sees the devices too: only renaming and removing are the owner's and admins'.
    await lookAtHome(at, 'minh');
    expect(await screen.findByText('Bi')).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: '\u2068Bi\u2069, \u2068Online\u2069' }));
    expect(screen.getByRole('link', { name: '\u2068Bo\u2069, \u2068Offline\u2069' }));
    expect(screen.getByText('Online')).toBeOnTheScreen();
    expect(screen.getByText('Offline')).toBeOnTheScreen();
  });

  test('a home without devices says so', async () => {
    const at = await household();
    await lookAtHome(at, 'linh');
    expect(await screen.findByText('No devices in this home yet.')).toBeOnTheScreen();
  });

  test('a device without a name goes by what it is, in the phone’s language', async () => {
    const at = await household();
    await at.add(undefined, HELLO);
    await at.add(undefined, LAMP);
    await at.add();
    await lookAtHome(at, 'linh', { languages: ['vi'] });
    expect(await screen.findByText('Robot')).toBeOnTheScreen();
    expect(screen.getAllByText('Thiết bị', { exact: true })).toHaveLength(3);
    expect(screen.getAllByText('Trực tuyến')).toHaveLength(2);
    expect(screen.getByText('Ngoại tuyến')).toBeOnTheScreen();
  });
});

describe('what each role is offered', () => {
  test('the owner and an admin add a device, from the home; a member does not', async () => {
    const at = await household();
    for (const viewer of ['linh', 'an'] as const) {
      await lookAtHome(at, viewer);
      await fireEvent.press(await screen.findByRole('button', { name: 'Add a device' }));
      expect(router.push).toHaveBeenLastCalledWith(`/homes/${at.home.id}/devices/new`);
      await screen.unmount();
    }
    await lookAtHome(at, 'minh');
    expect(await screen.findByText('No devices in this home yet.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add a device' })).toBeNull();
  });

  test('the owner and an admin rename and remove a device', async () => {
    const at = await household();
    const bi = await at.add('Bi', HELLO);
    for (const viewer of ['linh', 'an'] as const) {
      await look(at, viewer, bi.id);
      expect(screen.getByTestId('device-name')).toBeOnTheScreen();
      expect(screen.getByDisplayValue('Bi')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: REMOVE })).toBeOnTheScreen();
      await screen.unmount();
    }
  });

  test('a member sees the device, and neither renames nor removes it', async () => {
    const at = await household();
    await at.add('Bo');
    const bi = await at.add('Bi', HELLO);
    await look(at, 'minh', bi.id);
    expect(screen.getByText('Bi')).toBeOnTheScreen();
    expect(screen.getByText('Online')).toBeOnTheScreen();
    expect(screen.queryByTestId('device-name')).toBeNull();
    expect(screen.queryByRole('button', { name: REMOVE })).toBeNull();
  });

  test('a device from a cloud that cannot rename it is shown, and removed, but not renamed', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await look(at, 'linh', bi.id, { transport: new WithoutETags(at.cloud) });
    expect(screen.getByText('Bi')).toBeOnTheScreen();
    expect(screen.queryByTestId('device-name')).toBeNull();
    expect(screen.getByRole('button', { name: REMOVE })).toBeOnTheScreen();
  });
});

describe('what the page says of the device', () => {
  test('what it is, once it has said, and when it was added', async () => {
    const at = await household();
    const bi = await at.add('Bi', HELLO);
    await look(at, 'linh', bi.id);
    expect(screen.getByText('Online')).toBeOnTheScreen();
    for (const [label, value] of [
      ['Type', 'Robot'],
      ['Model', 'concept-v0'],
      ['Software version', '0.4.0'],
    ]) {
      expect(screen.getByText(label)).toBeOnTheScreen();
      expect(screen.getByText(value)).toBeOnTheScreen();
    }
    expect(screen.getByText('Added to the home')).toBeOnTheScreen();
    expect(screen.getByText('November 3, 2026', unmarked)).toBeOnTheScreen();
  });

  // Its software is what the device names it, which no rule of a name holds (the app API, Names).
  test.each([
    ['0.4.0\u2028beta\u202e', '0.4.0 beta'],
    ['\u200b', null],
  ])('its software %j shows as every side shows a value: %j', async (software, shows) => {
    const at = await household();
    const bi = await at.add('Bi', { ...HELLO, software });
    await look(at, 'linh', bi.id);
    expect(screen.getByText('concept-v0')).toBeOnTheScreen();
    if (shows === null) {
      expect(screen.queryByText('Software version')).toBeNull();
    } else {
      expect(screen.getByText('Software version')).toBeOnTheScreen();
      expect(screen.getByText(shows)).toBeOnTheScreen();
    }
  });

  test('before its first hello, only that it is a device, and when it was added', async () => {
    const at = await household();
    const device = await at.add();
    await look(at, 'minh', device.id, { languages: ['vi'] });
    expect(screen.getByText('Ngoại tuyến')).toBeOnTheScreen();
    // Its name and its kind: a device, until it says what it is.
    expect(screen.getAllByText('Thiết bị')).toHaveLength(2);
    expect(screen.queryByText('Mẫu')).toBeNull();
    expect(screen.queryByText('Phiên bản phần mềm')).toBeNull();
    expect(screen.getByText('Ngày thêm vào nhà')).toBeOnTheScreen();
    expect(screen.getByText('3 tháng 11, 2026', unmarked)).toBeOnTheScreen();
  });

  test('a kind the app does not know is a device, with what it said of itself', async () => {
    const at = await household();
    const lamp = await at.add(undefined, LAMP);
    await look(at, 'linh', lamp.id);
    expect(screen.getByDisplayValue('Device')).toBeOnTheScreen();
    expect(screen.getByText('lamp-1')).toBeOnTheScreen();
    expect(screen.getByText('2.0.1')).toBeOnTheScreen();
  });

  test('a device no longer in the home is said so, and stays so while read again', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await at.api.removeDevice(at.home.id, bi.id);
    const cloud = failing(at.cloud);
    const queries = untried();
    await renderScreen(
      <Account transport={cloud.transport} secrets={at.sessions.linh} queries={queries}>
        <DeviceScreen homeId={at.home.id} deviceId={bi.id} />
      </Account>,
    );
    expect(await screen.findByText('This device is no longer in the home.')).toBeOnTheScreen();
    // A read in the background, as when the app comes to the front: the page stays meanwhile.
    cloud.held.add('devices');
    await act(async () => {
      void queries.refetchQueries({ queryKey: devicesOf(at.home.id) });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText('This device is no longer in the home.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Loading this device')).toBeNull();
    await cloud.release();
    expect(screen.getByText('This device is no longer in the home.')).toBeOnTheScreen();
  });

  describe.each([
    ['over the list read a minute ago', true],
    ['over no list yet', false],
  ])('%s', (_, cached) => {
    test('opened while a read sent before the device was added is under way: read again, not gone', async () => {
      const at = await household();
      const cloud = sentBefore(at.cloud);
      const queries = untried();
      // The home's devices as read a minute ago, or none yet: the home's page under it reads them.
      if (cached) {
        queries.setQueryData(devicesOf(at.home.id), [], { updatedAt: Date.now() - 60_000 });
      }
      const opening = createRef<Opening>();
      await renderScreen(
        <Account transport={cloud.transport} secrets={at.sessions.linh} queries={queries}>
          <Later under={<Devices homeId={at.home.id} />} ref={opening} />
        </Account>,
      );
      await waitFor(() => expect(cloud.kept()).toBe(1));
      // Bi is added on another phone, and its page opened, while that read is under way.
      const bi = await at.add('Bi');
      await act(async () =>
        opening.current?.open(<DeviceScreen homeId={at.home.id} deviceId={bi.id} />),
      );
      expect(await screen.findByLabelText('Loading this device')).toBeOnTheScreen();
      await cloud.deliver();
      expect(await screen.findByDisplayValue('Bi')).toBeOnTheScreen();
      expect(screen.queryByText('This device is no longer in the home.')).toBeNull();
      expect(cloud.state.sent).toBe(2);
    });

    test('opened as a link opens it, that read heard before the page drops it: read again, not gone', async () => {
      const at = await household();
      const cloud = sentBefore(at.cloud);
      const queries = untried();
      const key = devicesOf(at.home.id);
      if (cached) queries.setQueryData(key, [], { updatedAt: Date.now() - 60_000 });
      // The homes are known, so the device's own page, not its home's skeleton, is what commits.
      queries.setQueryData(HOMES, (await at.api.homes()).homes);
      const opening = createRef<Opening>();
      await renderScreen(
        <Account transport={cloud.transport} secrets={at.sessions.linh} queries={queries}>
          <Later under={<Devices homeId={at.home.id} />} ref={opening} />
        </Account>,
      );
      await waitFor(() => expect(cloud.kept()).toBe(1));
      const bi = await at.add('Bi');
      // The read sent before Bi was added is heard as React commits Bi's page, before the page's
      // effects, which a page opened as a link opens it runs in a later task.
      const heard: { status?: string } = {};
      const hear = () => {
        heard.status ??= queries.getQueryState(key)?.fetchStatus;
        cloud.hearFirst();
      };
      await outsideAct(async () => {
        opening.current?.open(
          <>
            <DeviceScreen homeId={at.home.id} deviceId={bi.id} />
            <OnCommit run={hear} />
          </>,
        );
        // The page has read of its own, and heard of the cache: TanStack Query tells it in a timer.
        await waitFor(() => expect(cloud.state.sent).toBeGreaterThan(1));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(heard.status).toBe('fetching');
      expect(screen.queryByText('This device is no longer in the home.')).toBeNull();
      expect(screen.getByLabelText('Loading this device')).toBeOnTheScreen();
      await cloud.deliver();
      expect(await screen.findByDisplayValue('Bi')).toBeOnTheScreen();
      expect(screen.queryByText('This device is no longer in the home.')).toBeNull();
    });
  });

  test('given another device as it stays open, over a read sent before it was added: read again', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const cloud = sentBefore(at.cloud, { keeping: false });
    const queries = untried();
    const opening = createRef<Opening>();
    await renderScreen(
      <Account transport={cloud.transport} secrets={at.sessions.linh} queries={queries}>
        <Later under={<Devices homeId={at.home.id} />} ref={opening} />
      </Account>,
    );
    await act(async () =>
      opening.current?.open(<DeviceScreen homeId={at.home.id} deviceId={bi.id} />),
    );
    expect(await screen.findByDisplayValue('Bi')).toBeOnTheScreen();
    const before = cloud.state.sent;
    // The home's page reads its devices again, and Bo is added on another phone meanwhile.
    cloud.state.keeping = true;
    await act(async () => {
      void queries.refetchQueries({ queryKey: devicesOf(at.home.id) });
    });
    await waitFor(() => expect(cloud.kept()).toBe(1));
    const bo = await at.add('Bo');
    // The same page, given Bo, as a route's parameters change.
    await act(async () =>
      opening.current?.open(<DeviceScreen homeId={at.home.id} deviceId={bo.id} />),
    );
    expect(screen.queryByText('This device is no longer in the home.')).toBeNull();
    await cloud.deliver();
    expect(await screen.findByDisplayValue('Bo')).toBeOnTheScreen();
    expect(screen.queryByText('This device is no longer in the home.')).toBeNull();
    // The home's read, and the page's own.
    expect(cloud.state.sent).toBe(before + 2);
  });
});

describe('renaming', () => {
  test("changes the device's name in the home", async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await look(at, 'an', bi.id);
    expect(screen.queryByRole('button', { name: SAVE })).toBeNull();
    // Spaces around the same name change nothing.
    await fireEvent.changeText(screen.getByTestId('device-name'), 'Bi ');
    expect(screen.queryByRole('button', { name: SAVE })).toBeNull();
    await fireEvent.changeText(screen.getByTestId('device-name'), '  Bi Bo ');
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(screen.queryByRole('button', { name: SAVE })).toBeNull());
    // Save goes as the rename succeeds; the field shows the new name with TanStack Query's next
    // notice, a tick later. Its raw value: RNTL's matchers trim, and so match what was typed too.
    await waitFor(() => expect(screen.getByTestId('device-name').props.value).toBe('Bi Bo'));
    expect((await at.device(bi.id)).name).toBe('Bi Bo');
  });

  test("the home's list has the new name at once, while the devices are read again", async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const held = new Held(at.cloud);
    await renderScreen(
      <Account transport={held} secrets={at.sessions.linh}>
        <HomeDevices home={at.home} />
        <DeviceScreen homeId={at.home.id} deviceId={bi.id} />
      </Account>,
    );
    await screen.findByTestId('device-name');
    held.hold = true;
    await fireEvent.changeText(screen.getByTestId('device-name'), 'Bi Bo');
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    expect(await screen.findByText('Bi Bo')).toBeOnTheScreen();
    expect(held.waiting).toHaveLength(1);
    held.release();
    await waitFor(() => expect(screen.queryByRole('button', { name: SAVE })).toBeNull());
  });

  test('a name changed meanwhile is said so, and the change can be saved again', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await look(at, 'linh', bi.id);
    await at.api.updateDevice(at.home.id, bi.id, { name: 'Bé Bi' }, bi.etag!);
    await fireEvent.changeText(screen.getByTestId('device-name'), 'Bi Bo');
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    expect(
      await screen.findByText(
        'Someone changed this device meanwhile, and the page shows it as it is now. Save again if you still want your change.',
      ),
    ).toBeOnTheScreen();
    // What the person typed stays, and saving now goes over the name read since.
    expect(screen.getByDisplayValue('Bi Bo')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    await waitFor(async () => expect((await at.device(bi.id)).name).toBe('Bi Bo'));
  });

  test('offline, Save and Remove are faint, and the keyboard saves nothing; the name typed stays', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const queries = newQueryClient(runtimeSettings().queries);
    await look(at, 'linh', bi.id, { queries });
    await fireEvent.changeText(screen.getByTestId('device-name'), 'Bi Bo');
    await goOffline();
    expect(screen.getByRole('button', { name: SAVE })).toBeDisabled();
    expect(screen.getByRole('button', { name: REMOVE })).toBeDisabled();
    await fireEvent(screen.getByTestId('device-name'), 'submitEditing');
    expect(queries.getMutationCache().getAll()).toEqual([]);
    expect(screen.getByDisplayValue('Bi Bo')).toBeOnTheScreen();
    await goOnline();
    expect(screen.getByRole('button', { name: REMOVE })).toBeEnabled();
    await fireEvent(screen.getByTestId('device-name'), 'submitEditing');
    await waitFor(() => expect(screen.queryByRole('button', { name: SAVE })).toBeNull());
    expect((await at.device(bi.id)).name).toBe('Bi Bo');
  });

  test('drops, as they are typed, the characters that no name holds, and refuses a name that breaks the other rules', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await look(at, 'linh', bi.id);
    await fireEvent.changeText(screen.getByTestId('device-name'), 'Bi\nBo\u202e');
    expect(screen.getByTestId('device-name').props.value).toBe('BiBo');
    // A name that shows nothing is no name; selectors and tags where none may be come from a
    // paste, and the fault says so, unless the name is too long without them too.
    const hidden = 'This name contains hidden characters. Type it instead of pasting it.';
    const long = 'Type a name of up to 100 characters.';
    const faults = [
      ['\u200b', long],
      ['Bi\ufe0f\ufe0f', hidden],
      ['Bi\u{e0041}', hidden],
      [`${'B'.repeat(100)}\u{e0041}`, hidden],
      [`${'B'.repeat(101)}\u{e0041}`, long],
    ];
    for (const [name, fault] of faults) {
      await fireEvent.changeText(screen.getByTestId('device-name'), name);
      expect(screen.getByTestId('device-name').props.value).toBe(name);
      await fireEvent.press(screen.getByRole('button', { name: SAVE }));
      expect(screen.getByText(fault)).toBeOnTheScreen();
    }
    expect(await at.names()).toEqual(['Bi']);
  });

  test('needs a name, of up to 100 characters', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await look(at, 'linh', bi.id);
    for (const name of ['   ', 'B'.repeat(101)]) {
      await fireEvent.changeText(screen.getByTestId('device-name'), name);
      await fireEvent.press(screen.getByRole('button', { name: SAVE }));
      expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    }
    // A hundred characters are a name; two devices may share one.
    await at.add('B'.repeat(100));
    await fireEvent.changeText(screen.getByTestId('device-name'), 'B'.repeat(100));
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(screen.queryByRole('button', { name: SAVE })).toBeNull());
    expect(screen.queryByText('Type a name of up to 100 characters.')).toBeNull();
    expect(await at.names()).toEqual(['B'.repeat(100), 'B'.repeat(100)]);
  });

  test('a role taken away while the page is open is said so, not as a change meanwhile', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    await look(at, 'an', bi.id);
    // The owner makes An a member again, while An's page still offers the admin's rename.
    const an = await at.member('An');
    await at.api.updateMember(at.home.id, an.id, { role: 'member' }, an.etag);
    await fireEvent.changeText(screen.getByTestId('device-name'), 'Bi Bo');
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    expect(
      await screen.findByText('Your role in this home does not allow this.'),
    ).toBeOnTheScreen();
    expect((await at.device(bi.id)).name).toBe('Bi');
  });
});

describe('removing', () => {
  test('asks first, says what stays on the robot and where its reset is, and removes it only once agreed', async () => {
    const at = await household();
    const bi = await at.add('Bi', HELLO);
    const alert = dialogs();
    await look(at, 'linh', bi.id);
    await fireEvent.press(screen.getByRole('button', { name: REMOVE }));
    expect(alert).toHaveBeenCalledWith(
      'Remove \u2068Bi\u2069?',
      'It leaves \u2068Nhà Linh\u2069, and can be set up again. It keeps its Wi-Fi network, its name and its settings. To give it to someone else, reset it instead: hold a finger on its face, then choose Settings > About > Reset to factory settings. If it is online, it leaves the home by itself.',
      expect.any(Array),
    );
    press(alert, 'cancel');
    expect(await at.names()).toEqual(['Bi']);
    await fireEvent.press(screen.getByRole('button', { name: REMOVE }));
    press(alert, 'destructive');
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(router.replace).not.toHaveBeenCalled();
    expect(await at.names()).toEqual([]);
  });

  test('in Vietnamese, the dialog says the same, with the robot reset as its screen names it', async () => {
    const at = await household();
    const bi = await at.add('Bi', HELLO);
    const alert = dialogs();
    await look(at, 'an', bi.id, { languages: ['vi'] });
    await fireEvent.press(screen.getByRole('button', { name: 'Xoá khỏi nhà' }));
    expect(alert.mock.calls[0].slice(0, 2)).toEqual([
      'Xoá \u2068Bi\u2069 khỏi nhà?',
      'Robot sẽ rời \u2068Nhà Linh\u2069, và có thể được cài đặt lại. Nó vẫn giữ mạng Wi-Fi, tên và các cài đặt của mình. Để trao nó cho người khác, hãy khôi phục cài đặt gốc thay vì xoá: giữ ngón tay trên khuôn mặt của robot, rồi chọn Settings > About > Reset to factory settings. Nếu đang trực tuyến, robot sẽ tự rời khỏi nhà.',
    ]);
    expect(alert.mock.calls[0][2]!.map((button) => button.text)).toEqual(['Huỷ', 'Xoá']);
  });

  test('a device of a kind the app does not know is told to reset, with no path it cannot know', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const alert = dialogs();
    await look(at, 'linh', bi.id);
    await fireEvent.press(screen.getByRole('button', { name: REMOVE }));
    expect(alert.mock.calls[0][1]).toBe(
      'It leaves \u2068Nhà Linh\u2069, and can be set up again. It keeps its Wi-Fi network, its name and its settings: reset it to its factory settings before you give it to someone else.',
    );
    await screen.unmount();
    await look(at, 'an', bi.id, { languages: ['vi'] });
    await fireEvent.press(screen.getByRole('button', { name: 'Xoá khỏi nhà' }));
    expect(alert.mock.calls[1][1]).toBe(
      'Thiết bị sẽ rời \u2068Nhà Linh\u2069, và có thể được cài đặt lại. Nó vẫn giữ mạng Wi-Fi, tên và các cài đặt của mình: hãy khôi phục cài đặt gốc cho thiết bị trước khi trao nó cho người khác.',
    );
  });

  test('a page that a link opened goes to the home after the removal, having no page to go back to', async () => {
    const at = await household();
    const bi = await at.add('Bi', HELLO);
    const alert = dialogs();
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    await look(at, 'linh', bi.id);
    await fireEvent.press(screen.getByRole('button', { name: REMOVE }));
    press(alert, 'destructive');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/homes/${at.home.id}`));
    expect(router.back).not.toHaveBeenCalled();
    expect(await at.names()).toEqual([]);
  });

  test('a device removed meanwhile is no failure', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const alert = dialogs();
    await look(at, 'linh', bi.id);
    await at.api.removeDevice(at.home.id, bi.id);
    await fireEvent.press(screen.getByRole('button', { name: REMOVE }));
    press(alert, 'destructive');
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a removal that the role no longer allows is said so', async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const alert = dialogs();
    await look(at, 'an', bi.id);
    const an = await at.member('An');
    await at.api.updateMember(at.home.id, an.id, { role: 'member' }, an.etag);
    await fireEvent.press(screen.getByRole('button', { name: REMOVE }));
    press(alert, 'destructive');
    expect(
      await screen.findByText('Your role in this home does not allow this.'),
    ).toBeOnTheScreen();
    expect(router.back).not.toHaveBeenCalled();
    expect(await at.names()).toEqual(['Bi']);
  });
});

test('leaving the home forgets its devices too', async () => {
  const at = await household();
  await at.add('Bi');
  const alert = dialogs();
  const queries = newQueryClient(runtimeSettings().queries);
  // Every query of the home's: its key names the home.
  const ofHome = () =>
    queries
      .getQueryCache()
      .findAll()
      .filter((query) => query.queryKey.includes(at.home.id));
  await lookAtHome(at, 'minh', { queries });
  expect(await screen.findByText('Bi')).toBeOnTheScreen();
  expect(ofHome().map((query) => query.queryKey)).toContainEqual(
    expect.arrayContaining(['devices']),
  );
  await screen.unmount();
  await renderScreen(
    <Account transport={at.cloud} secrets={at.sessions.minh} queries={queries}>
      <PersonScreen homeId={at.home.id} memberId={(await at.member('Minh')).id} />
    </Account>,
  );
  await fireEvent.press(await screen.findByRole('button', { name: 'Leave the home' }));
  press(alert, 'destructive');
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  expect(ofHome()).toEqual([]);
});

describe('a read that fails', () => {
  test("of the home's devices, once shown: they stay, and Refresh reads them again", async () => {
    const at = await household();
    await at.add('Bi', HELLO);
    const { down, reads, transport } = failing(at.cloud);
    const queries = untried();
    await lookAtHome(at, 'linh', { queries, transport });
    await screen.findByText('Bi');
    down.add('devices');
    await readAgain(queries);
    // The home's screen says it once, above all it shows, though the devices are another module's.
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByText('Bi')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    down.clear();
    const before = reads('devices');
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(reads('devices')).toBe(before + 1);
  });

  // Each read the page shows, the homes too: a notice that left one out would say nothing.
  test.each(['devices', 'homes'] as const)(
    'of the %s, once a read showed the device gone: that stays, under the notice',
    async (read) => {
      const at = await household();
      const bi = await at.add('Bi');
      const { down, transport } = failing(at.cloud);
      const queries = untried();
      await renderScreen(
        <Account transport={transport} secrets={at.sessions.linh} queries={queries}>
          <DeviceScreen homeId={at.home.id} deviceId={bi.id} />
        </Account>,
      );
      expect(await screen.findByRole('header', { name: 'About this device' })).toBeOnTheScreen();
      await at.api.removeDevice(at.home.id, bi.id);
      await readAgain(queries);
      expect(await screen.findByText('This device is no longer in the home.')).toBeOnTheScreen();
      down.add(read);
      await readAgain(queries);
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('This device is no longer in the home.')).toBeOnTheScreen();
    },
  );

  test("of the home's devices, before any: why, in their place, and Try again reads them", async () => {
    const at = await household();
    await at.add('Bi', HELLO);
    const { down, transport } = failing(at.cloud);
    down.add('devices');
    await lookAtHome(at, 'linh', { queries: untried(), transport });
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    // The rest of the home is there, and adding a device too.
    expect(screen.getByRole('button', { name: 'Add a device' })).toBeOnTheScreen();
    await goOffline();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
    down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Bi')).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test("of a device's page, before anything: why, and Try again, faint while the phone is offline", async () => {
    const at = await household();
    const bi = await at.add('Bi');
    const { down, transport } = failing(at.cloud);
    down.add('devices');
    await renderScreen(
      <Account transport={transport} secrets={at.sessions.linh} queries={untried()}>
        <DeviceScreen homeId={at.home.id} deviceId={bi.id} />
      </Account>,
    );
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    await goOffline();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
    down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'About this device' })).toBeOnTheScreen();
  });

  test('every read of the home failing at once: all it shows stays, under one notice', async () => {
    const at = await household();
    await at.add('Bi', HELLO);
    const { down, reads, transport } = failing(at.cloud);
    const queries = untried();
    await lookAtHome(at, 'linh', { queries, transport });
    await screen.findByText('Bi');
    await screen.findByText('Minh');
    for (const read of ['homes', 'members', 'invitations', 'devices'] as const) down.add(read);
    await readAgain(queries);
    expect(screen.getAllByText(OUTDATED)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Refresh' })).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
    expect(screen.getByText('Bi')).toBeOnTheScreen();
    expect(screen.getByText('Minh')).toBeOnTheScreen();
    down.clear();
    const before = { homes: reads('homes'), members: reads('members'), devices: reads('devices') };
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(reads('homes')).toBe(before.homes + 1);
    expect(reads('members')).toBe(before.members + 1);
    expect(reads('devices')).toBe(before.devices + 1);
  });

  test("of the homes, once a device's page is shown: the page says so too", async () => {
    const at = await household();
    const bi = await at.add('Bi', HELLO);
    const { down, reads, transport } = failing(at.cloud);
    const queries = untried();
    await look(at, 'linh', bi.id, { queries, transport });
    down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'About this device' })).toBeOnTheScreen();
    down.clear();
    const before = reads('homes');
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(reads('homes')).toBe(before + 1);
  });
});
