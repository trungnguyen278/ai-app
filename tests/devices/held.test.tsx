// SPDX-License-Identifier: MIT
// A device that the cloud holds, on its page and in its home (the app API 1.21, Confirming a held
// device), on the simulated cloud, which holds it as the cloud link 3.17 does: what the page says,
// the question before a confirmation, the confirmation, who makes it, and how the page reads the
// device until it is online.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { DeviceScreen, HomeDevices } from '@/src/devices';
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
import { ROLE_REFUSED, roleRequired, UNSERVED } from '../shared/cloud/failing';
import { HELLO, Robot } from '../shared/cloud/robot';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
const UNMARKED = { normalizer: (text: string) => text.replace(/[\u2066-\u2069]/g, '') };
const TITLE = 'Bi is waiting to be confirmed';
const DETAIL =
  'Bi lost what it kept, and someone outside this home set it up again. It works for no one until someone in the home confirms it. Confirm it if it is with you. If it is not, remove it from the home.';
const CONFIRM = { name: unmarked('Confirm Bi') };
const REMOVE = { name: 'Remove from the home' };
const JOINING = 'Bi is confirmed. Waiting for it to come online.';
/** The time between reads of a device that the page follows, in milliseconds. */
const POLL = runtimeSettings().devices.update_poll * 1000;
/** How long the page reads a device after a confirmation, in milliseconds. */
const FOLLOW = runtimeSettings().devices.follow_after_confirm * 1000;
/** A robot of the cloud link 3.17, which names the registration that it signed last. */
const HOLDING: DeviceHello = { ...HELLO, link: '3.17', software: '0.11.0' };

/** Linh's home, with Minh a member, and her robot Bi, which someone outside set up again: the
 *  cloud holds it. */
async function withHeld() {
  const linh = await signedIn('Linh', simulatedCloud());
  const home = await linh.api.createHome(HOME);
  const minh = await signedIn('Minh', linh.cloud);
  const { code } = await linh.api.createInvitation(home.id);
  await minh.api.acceptInvitation(code);
  const robot = new Robot('4a4ce4bd-2853-43d8-98dc-3dc06daec6e5');
  const { challenge, server } = await linh.api.createDeviceChallenge(home.id);
  const registration = robot.register(challenge, server);
  const { device } = await linh.api.registerDevice(home.id, { registration, name: 'Bi' });
  const cloud = linh.cloud;
  expect(cloud.connectDevice(robot.key, HOLDING, {}, robot.lastRegistration)).toBe('hello');
  cloud.disconnectDevice(robot.key);
  const elsewhere = 'registration-elsewhere';
  expect(cloud.connectDevice(robot.key, HOLDING, {}, elsewhere)).toBe('authorization_pending');
  /** The robot asks for a token again, naming what it named while held. */
  const asksAgain = () => cloud.connectDevice(robot.key, HOLDING, {}, elsewhere);
  return { cloud, home, device, robot, linh, minh, asksAgain };
}

type Held = Awaited<ReturnType<typeof withHeld>>;

/** A way to the cloud that counts its reads and the confirmations sent, and answers each
 *  confirmation as `instead` says, if it says. */
function counting(held: Held, instead?: CloudResponse | 'none') {
  const sent = { reads: 0, confirms: 0 };
  const transport: Transport = {
    send: async (request: CloudRequest) => {
      if (request.method === 'GET') sent.reads += 1;
      if (request.method === 'POST' && request.target.endsWith(':confirm')) {
        sent.confirms += 1;
        if (instead === 'none') throw new Unreachable('timeout');
        if (instead !== undefined) return instead;
      }
      return held.cloud.send(request);
    },
  };
  return { sent, transport };
}

async function look(held: Held, who: 'linh' | 'minh' = 'linh', transport?: Transport) {
  await renderScreen(
    <Account transport={transport ?? held.cloud} secrets={held[who].secrets}>
      <DeviceScreen homeId={held.home.id} deviceId={held.device.id} />
    </Account>,
  );
  await screen.findByRole('header', { name: 'About this device' });
}

function dialogs() {
  return jest.spyOn(Alert, 'alert').mockImplementation(() => {});
}

/** Presses the button of the latest dialog that `label` names. */
async function choose(alert: ReturnType<typeof dialogs>, label: string) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  await act(async () => buttons.find((button) => button.text === label)?.onPress?.());
}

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

/** `text` as a notice's or a button's name, whatever isolating marks MF2 puts around its values. */
function unmarked(text: string): RegExp {
  const marks = '[\\u2066-\\u2069]*';
  const escaped = [...text].map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${marks}${escaped.join(marks)}${marks}$`);
}

test('the page says the device is held at its top, with its confirmation and its removal side by side', async () => {
  const held = await withHeld();
  await look(held);
  expect(screen.getByRole('status', { name: unmarked(TITLE) })).toBeOnTheScreen();
  expect(screen.getByText(DETAIL, UNMARKED)).toBeOnTheScreen();
  expect(screen.getByRole('button', CONFIRM)).toBeEnabled();
  // One removal, beside the confirmation, and none at the page's end.
  const section = screen.getByTestId('held');
  expect(screen.getAllByRole('button', REMOVE)).toHaveLength(1);
  expect(section).toContainElement(screen.getByRole('button', REMOVE));
  expect(section).toContainElement(screen.getByRole('button', CONFIRM));
});

test("a device that is not held shows no hold, and its removal at the page's end", async () => {
  const held = await withHeld();
  await held.linh.api.confirmDevice(held.home.id, held.device.id);
  await look(held);
  expect(screen.queryByTestId('held')).toBeNull();
  expect(screen.queryByRole('button', CONFIRM)).toBeNull();
  expect(screen.getByRole('button', REMOVE)).toBeOnTheScreen();
});

test.each(['linh', 'minh'] as const)(
  'the question comes first, and %s confirms only once it is answered: then the page waits for the device, reading it until it is online',
  async (who) => {
    const held = await withHeld();
    const { sent, transport } = counting(held);
    const alert = dialogs();
    await look(held, who, transport);
    await fireEvent.press(screen.getByRole('button', CONFIRM));
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message] = alert.mock.calls[0];
    expect([title, message].map((each) => each?.replace(/[\u2066-\u2069]/g, ''))).toEqual([
      'Is Bi with you?',
      'Confirm it only if it is with you. Once you confirm it, whoever has it can use it in Nhà Linh.',
    ]);
    // Cancelled, nothing is sent.
    await choose(alert, 'Cancel');
    expect(sent.confirms).toBe(0);
    await fireEvent.press(screen.getByRole('button', CONFIRM));
    jest.useFakeTimers();
    await choose(alert, 'Confirm');
    expect(sent.confirms).toBe(1);
    expect(await screen.findByRole('status', { name: unmarked(JOINING) })).toBeOnTheScreen();
    expect(screen.queryByTestId('held')).toBeNull();
    // The page reads the device every few seconds, while it is not online.
    const before = sent.reads;
    await advance(POLL * 2);
    expect(sent.reads).toBeGreaterThanOrEqual(before + 2);
    // The robot asks again, gets a token, and connects: the page shows it online, and stops.
    expect(held.asksAgain()).toBe('hello');
    await advance(POLL);
    await waitFor(() => expect(screen.getByText('Online')).toBeOnTheScreen());
    expect(screen.queryByRole('status', { name: unmarked(JOINING) })).toBeNull();
    const online = sent.reads;
    await advance(POLL * 3);
    expect(sent.reads).toBe(online);
  },
);

test('the page reads the device after a confirmation for a while only, and then shows it offline', async () => {
  const held = await withHeld();
  const { sent, transport } = counting(held);
  const alert = dialogs();
  await look(held, 'linh', transport);
  await fireEvent.press(screen.getByRole('button', CONFIRM));
  jest.useFakeTimers();
  await choose(alert, 'Confirm');
  expect(await screen.findByRole('status', { name: unmarked(JOINING) })).toBeOnTheScreen();
  await advance(FOLLOW);
  expect(screen.queryByRole('status', { name: unmarked(JOINING) })).toBeNull();
  expect(screen.getByText('Offline')).toBeOnTheScreen();
  const after = sent.reads;
  await advance(POLL * 3);
  expect(sent.reads).toBe(after);
});

test('a confirmation whose answer did not come through is offered again while a read shows the device held, which ends the follow', async () => {
  const held = await withHeld();
  const { sent, transport } = counting(held, UNSERVED);
  const alert = dialogs();
  await look(held, 'linh', transport);
  await fireEvent.press(screen.getByRole('button', CONFIRM));
  jest.useFakeTimers();
  await choose(alert, 'Confirm');
  expect(
    await screen.findByRole('alert', { name: 'The cloud cannot serve just now. Try again later.' }),
  ).toBeOnTheScreen();
  // Still held, as the cloud never got it: the page read it again, and offers it again.
  expect(screen.getByRole('button', CONFIRM)).toBeEnabled();
  expect(sent.confirms).toBe(1);
  // The read that shows it held ends the follow: nothing comes of a confirmation never made.
  await waitFor(() => expect(sent.reads).toBeGreaterThan(0));
  const after = sent.reads;
  await advance(POLL * 3);
  expect(sent.reads).toBeLessThanOrEqual(after + 1);
});

test('a confirmation that reached the cloud, its answer lost, waits for the device as one answered', async () => {
  const held = await withHeld();
  const transport: Transport = {
    send: async (request) => {
      const answer = await held.cloud.send(request);
      if (request.method === 'POST' && request.target.endsWith(':confirm')) {
        throw new Unreachable('timeout');
      }
      return answer;
    },
  };
  const alert = dialogs();
  await look(held, 'linh', transport);
  await fireEvent.press(screen.getByRole('button', CONFIRM));
  await choose(alert, 'Confirm');
  // The read that follows shows it confirmed: the page waits for it, and blames nothing.
  expect(await screen.findByRole('status', { name: unmarked(JOINING) })).toBeOnTheScreen();
  expect(screen.queryByTestId('held')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a confirmation that the cloud refuses for the role says so, and changes nothing', async () => {
  const held = await withHeld();
  const transport = roleRequired(
    held.cloud,
    (request) => request.method === 'POST' && request.target.endsWith(':confirm'),
  );
  let reads = 0;
  const counted: Transport = {
    send: (request) => {
      if (request.method === 'GET') reads += 1;
      return transport.send(request);
    },
  };
  const alert = dialogs();
  await look(held, 'minh', counted);
  await fireEvent.press(screen.getByRole('button', CONFIRM));
  jest.useFakeTimers();
  await choose(alert, 'Confirm');
  expect(await screen.findByRole('alert', { name: ROLE_REFUSED })).toBeOnTheScreen();
  expect(screen.queryByRole('status', { name: unmarked(JOINING) })).toBeNull();
  expect(screen.getByTestId('held')).toBeOnTheScreen();
  // Nothing comes of it: the page reads the device once, as after any refusal, and no more.
  const after = reads;
  await advance(POLL * 3);
  expect(reads).toBeLessThanOrEqual(after + 1);
});

test('offline, the confirmation waits, and the removal too', async () => {
  const held = await withHeld();
  await look(held);
  await goOffline();
  try {
    await waitFor(() => expect(screen.getByRole('button', CONFIRM)).toBeDisabled());
    expect(screen.getByRole('button', REMOVE)).toBeDisabled();
  } finally {
    await goOnline();
  }
});

test("the home's devices say that a held device needs confirming", async () => {
  const held = await withHeld();
  await renderScreen(
    <Account transport={held.cloud} secrets={held.linh.secrets}>
      <HomeDevices home={held.home} />
    </Account>,
  );
  expect(await screen.findByText('Needs confirming')).toBeOnTheScreen();
  expect(screen.getByRole('link', { name: unmarked('Bi, Needs confirming') })).toBeOnTheScreen();
});

test('a held device that also needs an update is said to need confirming first', async () => {
  const held = await withHeld();
  held.cloud.setLowest('robot', 'concept-v0', '9.0.0');
  await renderScreen(
    <Account transport={held.cloud} secrets={held.linh.secrets}>
      <HomeDevices home={held.home} />
    </Account>,
  );
  expect(await screen.findByText('Needs confirming')).toBeOnTheScreen();
  expect(screen.queryByText('Needs an update')).toBeNull();
});
