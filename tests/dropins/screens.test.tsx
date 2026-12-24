// SPDX-License-Identifier: MIT
// Dropping in from the app, on the simulated cloud and its rooms (the app API 1.17, Dropping in):
// where it is offered, the page of a home's devices that take one, the microphone asked first, the
// call screen with mute and hang-up, what it says of each end and refusal, and the records' page.
import type { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Alert, AppState, Linking, type AlertButton } from 'react-native';

import {
  CallProvider,
  CallScreen,
  DropInHistoryScreen,
  DropInScreen,
  HomeDropIn,
  type Media,
} from '@/src/dropins';
import { SimulatedMedia } from '@/src/dropins/adapters/simulated';
import { NoMedia } from '@/src/dropins/adapters/unavailable';
import type { DeviceHello, Transport } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';

import { Account, signedIn, simulatedCloud } from '../account/render';
import { renderScreen } from '../render';
import { failing, OUTDATED, readAgain, untried } from '../shared/cloud/failing';
import { Robot } from '../shared/cloud/robot';
import { Session, UPDATING } from '../shared/cloud/updating';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));
/** How many screens keep the phone lit now, as expo-keep-awake's hook does while it is mounted. */
const mockAwake = { count: 0 };
jest.mock('expo-keep-awake', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    useKeepAwake: () =>
      useEffect(() => {
        mockAwake.count += 1;
        return () => {
          mockAwake.count -= 1;
        };
      }, []),
  };
});

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
/** A value as the catalog shows it, isolated from the text around it. */
const v = (value: string) =>
  `${String.fromCodePoint(0x2068)}${value}${String.fromCodePoint(0x2069)}`;
const DROP_IN_ON_BI = { name: `Drop In on ${v('Bi')}` };
const NONE = 'No device of this home takes a Drop In now.';
const NO_RECORDS = 'No one has dropped in yet.';
const BLOCKED = "The microphone is off for this app. You can turn it on in the phone's settings.";

/** The hello of a robot that takes Drop Ins, its setting on, whose owner allows `privacy`. */
const DROPPING: DeviceHello = {
  ...UPDATING,
  link: '3.15',
  drop_in: { on: true },
  allowed_classes: ['informational', 'privacy'],
};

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

function Shown({
  bi,
  who,
  media,
  transport = bi.cloud,
  queries,
  children,
}: {
  bi: Bi;
  who: 'linh' | 'minh';
  media: Media;
  transport?: Transport;
  queries?: QueryClient;
  children: ReactNode;
}) {
  return (
    <Account transport={transport} secrets={bi[who].secrets} queries={queries}>
      <CallProvider media={media}>{children}</CallProvider>
    </Account>
  );
}

type Looking = {
  who?: 'linh' | 'minh';
  media?: Media;
  transport?: Transport;
  queries?: QueryClient;
};

/** The Drop In page, and beside it the call screen, which the page opens, and the records' page
 *  if the test says. */
async function look(bi: Bi, options: Looking & { call?: boolean; history?: boolean } = {}) {
  const {
    who = 'linh',
    media = new SimulatedMedia(bi.cloud),
    call = true,
    history = false,
    ...cloud
  } = options;
  const shown = await renderScreen(
    <Shown bi={bi} who={who} media={media} {...cloud}>
      <DropInScreen homeId={bi.home.id} />
      {call && <CallScreen homeId={bi.home.id} />}
      {history && <DropInHistoryScreen homeId={bi.home.id} />}
    </Shown>,
  );
  await screen.findByRole('header', { name: 'Devices' });
  return shown;
}

/** The home's records' page alone. */
async function lookBack(bi: Bi, options: Looking = {}) {
  const { who = 'linh', media = new SimulatedMedia(bi.cloud), ...cloud } = options;
  await renderScreen(
    <Shown bi={bi} who={who} media={media} {...cloud}>
      <DropInHistoryScreen homeId={bi.home.id} />
    </Shown>,
  );
  await screen.findByText(
    "Who dropped in on which of this home's devices, and when, the newest first.",
  );
}

/** Each of the app's watchers of the phone's state, which `watching` spied on, hears it change. */
function changed(watching: jest.SpyInstance, state: 'active' | 'background') {
  return act(() => {
    for (const [type, watcher] of watching.mock.calls) {
      if (type === 'change') watcher(state);
    }
  });
}

/** What the page's promises do before the next task. */
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** Linh drops in on Bi, and the call screen shows it under way. */
async function dropIn() {
  await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
  expect(await screen.findByText(`You and ${v('Bi')} hear each other.`)).toBeOnTheScreen();
}

function dialogs() {
  return jest.spyOn(Alert, 'alert').mockImplementation(() => {});
}

async function press(alert: ReturnType<typeof dialogs>, style: AlertButton['style']) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  await act(() => buttons.find((button) => button.style === style)?.onPress?.());
}

// The router's stand-ins keep their calls from one test to the next unless cleared.
beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe("Drop In on a home's screen", () => {
  const LEAD = 'Talk through a device of the home with whoever is near it.';
  const HISTORY = { name: 'Drop In history' };

  /** The home's Drop In, once its section shows: `transport` may hold the devices' read. */
  async function home(bi: Bi, transport?: Transport) {
    await renderScreen(
      <Shown bi={bi} who="linh" media={new SimulatedMedia(bi.cloud)} transport={transport}>
        <HomeDropIn home={bi.home} />
      </Shown>,
    );
    expect(await screen.findByText(LEAD)).toBeOnTheScreen();
  }

  test('offers a Drop In while a device takes one, and opens the Drop In page, or the history', async () => {
    const bi = await withBi({ ...DROPPING, drop_in: { on: false } });
    await home(bi);
    await fireEvent.press(await screen.findByRole('button', { name: 'Drop In' }));
    expect(router.push).toHaveBeenLastCalledWith(`/homes/${bi.home.id}/drop-in`);
    expect(screen.queryByText(NONE)).toBeNull();
    await fireEvent.press(screen.getByRole('button', HISTORY));
    expect(router.push).toHaveBeenLastCalledWith(`/homes/${bi.home.id}/drop-in/history`);
  });

  test('offers none while no device takes one, the service allows none, or the device is gone, and the history still', async () => {
    const bi = await withBi(UPDATING);
    await home(bi);
    expect(await screen.findByText(NONE)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Drop In' })).toBeNull();
    expect(screen.getByRole('button', HISTORY)).toBeOnTheScreen();
    await screen.unmount();
    bi.cloud.connectDevice(bi.robot.key, DROPPING, bi.session);
    bi.cloud.allowDropIn(false);
    await home(bi);
    expect(await screen.findByText(NONE)).toBeOnTheScreen();
    expect(screen.getByRole('button', HISTORY)).toBeOnTheScreen();
    await screen.unmount();
    // Linh dropped in on Bi, which has left the home since: the record stays in reach.
    bi.cloud.allowDropIn(true);
    const dropIn = await bi.linh.api.startDropIn(bi.home.id, bi.device.id);
    await bi.linh.api.endDropIn(bi.home.id, dropIn.id);
    await bi.linh.api.removeDevice(bi.home.id, bi.device.id);
    await home(bi);
    expect(await screen.findByText(NONE)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', HISTORY));
    expect(router.push).toHaveBeenLastCalledWith(`/homes/${bi.home.id}/drop-in/history`);
    await screen.unmount();
    await lookBack(bi);
    expect(await screen.findByText(`${v('Linh')} dropped in on ${v('Bi')}`)).toBeOnTheScreen();
  });

  test('says that none takes one only once it has read the devices, and offers the history meanwhile', async () => {
    const bi = await withBi(UPDATING);
    const { held, release, transport } = failing(bi.cloud);
    held.add('devices');
    await home(bi, transport);
    expect(screen.getByRole('button', HISTORY)).toBeOnTheScreen();
    expect(screen.queryByText(NONE)).toBeNull();
    await release();
    expect(await screen.findByText(NONE)).toBeOnTheScreen();
  });
});

describe('the Drop In page', () => {
  test('offers each device that takes one, or says why it cannot now', async () => {
    for (const [hello, connected, why] of [
      [{ ...DROPPING, drop_in: { on: false } }, true, 'Its Drop In is off'],
      [
        { ...DROPPING, allowed_classes: ['informational'] },
        true,
        'It does not allow what touches privacy',
      ],
      [DROPPING, false, 'Offline'],
    ] as [DeviceHello, boolean, string][]) {
      const bi = await withBi(hello, connected);
      await look(bi, { call: false });
      expect(await screen.findByText(why)).toBeOnTheScreen();
      expect(screen.queryByRole('button', DROP_IN_ON_BI)).toBeNull();
      await screen.unmount();
    }
    const bi = await withBi(UPDATING);
    await look(bi, { call: false });
    expect(await screen.findByText(NONE)).toBeOnTheScreen();
  });

  test('says so in an app that cannot join a room, and offers none', async () => {
    const bi = await withBi();
    await look(bi, { media: new NoMedia(), call: false });
    expect(
      screen.getByText('This version of the app cannot drop in. Use the app installed on a phone.'),
    ).toBeOnTheScreen();
    expect(await screen.findByRole('button', DROP_IN_ON_BI)).toBeDisabled();
  });

  test('asks for the microphone first, and starts nothing without it', async () => {
    const bi = await withBi();
    await look(bi, { media: new SimulatedMedia(bi.cloud, 'denied'), call: false });
    await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
    expect(
      await screen.findByText(
        'Drop In needs the microphone, so that the people near the device hear you.',
      ),
    ).toBeOnTheScreen();
    expect(router.push).not.toHaveBeenCalled();
    expect(bi.session.starts).toEqual([]);
    await screen.unmount();
    // Refused for good, the phone's settings turn it on.
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await look(bi, { media: new SimulatedMedia(bi.cloud, 'blocked'), call: false });
    await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open settings' }));
    expect(settings).toHaveBeenCalledTimes(1);
    expect(bi.session.starts).toEqual([]);
  });

  test("reads the microphone again as the app comes back, as from the phone's settings, and its notice goes", async () => {
    const bi = await withBi();
    jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    const watching = jest.spyOn(AppState, 'addEventListener');
    const media = new SimulatedMedia(bi.cloud, 'blocked');
    await look(bi, { media, call: false });
    await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open settings' }));
    // Back, the microphone still off: the notice stays.
    await changed(watching, 'active');
    await settled();
    expect(screen.getByText(BLOCKED)).toBeOnTheScreen();
    // The person turns it on; the app has not come back yet.
    media.microphone = 'granted';
    await changed(watching, 'background');
    await settled();
    expect(screen.getByText(BLOCKED)).toBeOnTheScreen();
    await changed(watching, 'active');
    await waitFor(() => expect(screen.queryByText(BLOCKED)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
    // Nothing starts by itself: the person drops in.
    expect(bi.session.starts).toEqual([]);
    await fireEvent.press(screen.getByRole('button', DROP_IN_ON_BI));
    await waitFor(() => expect(bi.session.starts).toHaveLength(1));
  });

  test('a question of the microphone that fails starts nothing, and leaves the page usable', async () => {
    const bi = await withBi();
    const media = new SimulatedMedia(bi.cloud);
    let failing = true;
    const ask = media.askMicrophone.bind(media);
    media.askMicrophone = () =>
      failing ? Promise.reject(new Error('permissions: no activity')) : ask();
    await look(bi, { media, call: false });
    await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
    expect(
      await screen.findByText(
        'Drop In needs the microphone, so that the people near the device hear you.',
      ),
    ).toBeOnTheScreen();
    expect(bi.session.starts).toEqual([]);
    failing = false;
    await fireEvent.press(screen.getByRole('button', DROP_IN_ON_BI));
    await waitFor(() => expect(bi.session.starts).toHaveLength(1));
    expect(router.push).toHaveBeenCalledWith(`/homes/${bi.home.id}/drop-in/call`);
  });
});

describe('the call screen', () => {
  test('starts it, opens the call, and goes live; mute and unmute; hanging up ends it, and the records show it', async () => {
    const bi = await withBi();
    // Bi joins once the test says.
    let join = () => {};
    bi.session.joinReply = () => new Promise((resolve) => (join = () => resolve({ joined: true })));
    await look(bi, { history: true });
    expect(mockAwake.count).toBe(0);
    await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
    expect(await screen.findByText(`Dropping in on ${v('Bi')}…`)).toBeOnTheScreen();
    expect(mockAwake.count).toBe(1);
    expect(router.push).toHaveBeenCalledWith(`/homes/${bi.home.id}/drop-in/call`);
    expect(screen.queryByRole('button', { name: 'Mute' })).toBeNull();
    await act(async () => join());
    expect(await screen.findByText(`You and ${v('Bi')} hear each other.`)).toBeOnTheScreen();
    expect(mockAwake.count).toBe(1);
    const [start] = bi.session.starts;
    expect(start.name).toBe('Linh');
    expect(bi.cloud.guestsOf(start.conversation)).toBe(1);
    // One at a time.
    expect(screen.getByRole('button', DROP_IN_ON_BI)).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Mute' }));
    expect(
      await screen.findByText(`Your microphone is off: ${v('Bi')} does not hear you.`),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Unmute' }));
    expect(await screen.findByText(`You and ${v('Bi')} hear each other.`)).toBeOnTheScreen();
    // The record shows it under way.
    expect(await screen.findByText(`${v('Linh')} dropped in on ${v('Bi')}`)).toBeOnTheScreen();
    expect(screen.getByText(/^Under way, since /)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Hang up' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(bi.session.ends).toEqual([[start.conversation, 'user']]));
    expect(bi.cloud.guestsOf(start.conversation)).toBe(0);
    await waitFor(() => expect(screen.queryByText(/^Under way, since /)).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', DROP_IN_ON_BI)).toBeEnabled());
    // Ended, the screen may sleep again.
    expect(mockAwake.count).toBe(0);
  });

  test("says why one ended that the person did not end: the device muted, the cloud's switch, the room lost", async () => {
    const bi = await withBi();
    await look(bi);
    await dropIn();
    await act(() =>
      bi.cloud.endConversation(bi.robot.key, bi.session.starts[0].conversation, 'muted'),
    );
    expect(
      await screen.findByText(`${v('Bi')} was muted, which ended the Drop In.`),
    ).toBeOnTheScreen();
    expect(mockAwake.count).toBe(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    await screen.unmount();
    await look(bi);
    await dropIn();
    await act(() => bi.cloud.allowDropIn(false));
    expect(await screen.findByText('The Drop In is no longer allowed.')).toBeOnTheScreen();
    await screen.unmount();
    // A room that the phone cannot join.
    bi.cloud.allowDropIn(true);
    const media = new SimulatedMedia(bi.cloud);
    media.join = () => Promise.reject(new Error('media: the room refused the join'));
    await look(bi, { media });
    await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
    expect(
      await screen.findByText('The connection was lost, which ended the Drop In.'),
    ).toBeOnTheScreen();
    await waitFor(() => expect(bi.session.ends.at(-1)?.[1]).toBe('user'));
  });

  test('says why the cloud refused one: the device busy, or an error that the API does not name', async () => {
    const bi = await withBi();
    for (const [answer, says] of [
      ['busy', `${v('Bi')} is in another conversation. Try again later.`],
      ['storage_full', `${v('Bi')} could not take the Drop In.`],
    ] as const) {
      bi.session.joinReply = async () => ({ error: answer });
      await look(bi);
      await fireEvent.press(await screen.findByRole('button', DROP_IN_ON_BI));
      expect(await screen.findByText(says)).toBeOnTheScreen();
      await screen.unmount();
    }
  });

  test('leaving the screen, or the app, hangs up', async () => {
    const bi = await withBi();
    await look(bi);
    await dropIn();
    await screen.unmount();
    await waitFor(() => expect(bi.session.ends).toHaveLength(1));
    const watching = jest.spyOn(AppState, 'addEventListener');
    await look(bi);
    await dropIn();
    await changed(watching, 'active');
    expect(bi.session.ends).toHaveLength(1);
    await changed(watching, 'background');
    await waitFor(() => expect(bi.session.ends).toHaveLength(2));
    expect(await screen.findByText('The Drop In has ended.')).toBeOnTheScreen();
  });

  test('with no Drop In, says so', async () => {
    const bi = await withBi();
    await renderScreen(
      <Shown bi={bi} who="linh" media={new SimulatedMedia(bi.cloud)}>
        <CallScreen homeId={bi.home.id} />
      </Shown>,
    );
    expect(await screen.findByText('There is no Drop In under way.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

describe('the records', () => {
  test('the owner deletes one, once the phone confirms it', async () => {
    const bi = await withBi();
    const dropIn = await bi.linh.api.startDropIn(bi.home.id, bi.device.id);
    await bi.linh.api.endDropIn(bi.home.id, dropIn.id);
    await lookBack(bi);
    const alert = dialogs();
    const remove = await screen.findByRole('button', {
      name: new RegExp(`^Delete the record of ${v('Linh')} dropping in on ${v('Bi')}, `),
    });
    await fireEvent.press(remove);
    expect(alert).toHaveBeenCalledWith(
      'Delete this record?',
      `No one in the home will see that ${v('Linh')} dropped in on ${v('Bi')}. A Drop In under way ends first.`,
      expect.any(Array),
    );
    await press(alert, 'cancel');
    expect((await bi.linh.api.dropIns(bi.home.id)).drop_ins).toHaveLength(1);
    await fireEvent.press(remove);
    await press(alert, 'destructive');
    expect(await screen.findByText(NO_RECORDS)).toBeOnTheScreen();
    expect((await bi.linh.api.dropIns(bi.home.id)).drop_ins).toEqual([]);
  });

  test("a member sees their own, and deletes none; the record keeps the device's name then", async () => {
    const bi = await withBi();
    const linhs = await bi.linh.api.startDropIn(bi.home.id, bi.device.id);
    await bi.linh.api.endDropIn(bi.home.id, linhs.id);
    const minhs = await bi.minh.api.startDropIn(bi.home.id, bi.device.id);
    await bi.minh.api.endDropIn(bi.home.id, minhs.id);
    const { etag } = await bi.linh.api.device(bi.home.id, bi.device.id);
    await bi.linh.api.updateDevice(bi.home.id, bi.device.id, { name: 'Bo' }, etag!);
    await lookBack(bi, { who: 'minh' });
    expect(await screen.findByText(`${v('Minh')} dropped in on ${v('Bi')}`)).toBeOnTheScreen();
    expect(
      screen.getByText("You see your own Drop Ins. The owner and admins see everyone's."),
    ).toBeOnTheScreen();
    expect(screen.queryByText(`${v('Linh')} dropped in on ${v('Bi')}`)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
  });

  test('come a page at a time, the newest first', async () => {
    const bi = await withBi();
    const { page_size } = runtimeSettings().cloud;
    for (let n = 0; n <= page_size; n += 1) {
      const dropIn = await bi.linh.api.startDropIn(bi.home.id, bi.device.id);
      await bi.linh.api.endDropIn(bi.home.id, dropIn.id);
    }
    await lookBack(bi);
    expect(await screen.findAllByText(`${v('Linh')} dropped in on ${v('Bi')}`)).toHaveLength(
      page_size,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() =>
      expect(screen.getAllByText(`${v('Linh')} dropped in on ${v('Bi')}`)).toHaveLength(
        page_size + 1,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  test('go one at a time: while one is deleted, the others wait', async () => {
    const bi = await withBi();
    for (let n = 0; n < 2; n += 1) {
      const dropIn = await bi.linh.api.startDropIn(bi.home.id, bi.device.id);
      await bi.linh.api.endDropIn(bi.home.id, dropIn.id);
    }
    // Linh's way to the cloud, which holds each deletion until the test lets it go.
    const held: (() => void)[] = [];
    const transport: Transport = {
      send: (request) =>
        request.method === 'DELETE'
          ? new Promise((resolve) => held.push(() => resolve(bi.cloud.send(request))))
          : bi.cloud.send(request),
    };
    await lookBack(bi, { transport });
    const alert = dialogs();
    const named = {
      name: new RegExp(`^Delete the record of ${v('Linh')} dropping in on ${v('Bi')}, `),
    };
    const [first] = await screen.findAllByRole('button', named);
    await fireEvent.press(first);
    await press(alert, 'destructive');
    await waitFor(() => expect(held).toHaveLength(1));
    // TanStack Query shows the deletion under way a tick after it is sent.
    await waitFor(() => expect(screen.getAllByRole('button', named)[0]).toBeBusy());
    const [deleting, other] = screen.getAllByRole('button', named);
    expect(deleting).toBeBusy();
    expect(other).toBeDisabled();
    await act(async () => held.shift()?.());
    await waitFor(() => expect(screen.getAllByRole('button', named)).toHaveLength(1));
    expect(screen.getByRole('button', named)).toBeEnabled();
  });
});

describe('a read that fails', () => {
  // Each read the page shows, the homes too: a notice that left one out would say nothing.
  test.each(['homes', 'devices'] as const)(
    'of the %s, once the Drop In page has shown them: the page stays, under the notice',
    async (read) => {
      const bi = await withBi();
      const { down, transport } = failing(bi.cloud);
      const queries = untried();
      await look(bi, { call: false, transport, queries });
      expect(await screen.findByRole('button', DROP_IN_ON_BI)).toBeOnTheScreen();
      expect(screen.queryByRole('status', { name: OUTDATED })).toBeNull();
      down.add(read);
      await readAgain(queries);
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', DROP_IN_ON_BI)).toBeOnTheScreen();
    },
  );

  test.each(['homes', 'devices', 'dropIns'] as const)(
    'of the %s, once the history has shown them: the page stays, under the notice',
    async (read) => {
      const bi = await withBi();
      // A record, whose device the page reads for its name.
      const dropIn = await bi.linh.api.startDropIn(bi.home.id, bi.device.id);
      await bi.linh.api.endDropIn(bi.home.id, dropIn.id);
      const record = `${v('Linh')} dropped in on ${v('Bi')}`;
      const { down, transport } = failing(bi.cloud);
      const queries = untried();
      await lookBack(bi, { transport, queries });
      expect(await screen.findByText(record)).toBeOnTheScreen();
      expect(screen.queryByRole('status', { name: OUTDATED })).toBeNull();
      down.add(read);
      await readAgain(queries);
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText(record)).toBeOnTheScreen();
    },
  );
});
