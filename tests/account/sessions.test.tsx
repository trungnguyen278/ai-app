// SPDX-License-Identifier: MIT
// Where the person is signed in, and signing out there, on the simulated cloud.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { SessionsScreen, SimulatedPhonesScreen, type MemorySecrets } from '@/src/account';
import { arranged } from '@/src/account/domain/sessions';
import type { Transport } from '@/src/shared/cloud';

import { goOffline, goOnline, renderScreen } from '../render';
import {
  CANNOT_SERVE,
  failing,
  OUTDATED,
  readAgain,
  untried,
  UNSERVED,
} from '../shared/cloud/failing';
import { Account, signedIn, signInElsewhere, simulatedCloud, Status } from './render';

const MINUTE = 60 * 1000;
const ONLY = "You're signed in on this phone only.";

/** Linh signed in on this phone, then on a Pixel 8, then on a phone that gave no name. */
async function elsewhere() {
  let now = Date.parse('2027-01-01T08:00:00Z');
  const cloud = simulatedCloud(() => now);
  const here = await signedIn('Linh', cloud);
  now += MINUTE;
  await signInElsewhere('Linh', cloud, 'Pixel 8');
  now += MINUTE;
  await signInElsewhere('Linh', cloud);
  now += MINUTE;
  return here;
}

async function open(transport: Transport, secrets: MemorySecrets, queries = untried()) {
  await renderScreen(
    <Account transport={transport} secrets={secrets} queries={queries}>
      <SessionsScreen />
      <Status />
    </Account>,
  );
  await screen.findAllByText(/^Last used /);
}

/** The phone's dialog, as the app asked for it: its title, message and buttons. */
function dialogs() {
  return jest.spyOn(Alert, 'alert').mockImplementation(() => {});
}

async function press(alert: ReturnType<typeof dialogs>, style: AlertButton['style']) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  await act(() => buttons.find((button) => button.style === style)?.onPress?.());
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const everywhere = () => button('Sign out everywhere else');
/** The sessions the cloud has for the person, by their labels. */
const left = async (api: Awaited<ReturnType<typeof signedIn>>['api']) =>
  (await api.sessions()).sessions.map((session) => session.label ?? null);

afterEach(() => jest.restoreAllMocks());

test('this phone comes first, then the others by their last use, whatever the cloud’s order', () => {
  const session = (id: string, last_use_time: string, current = false) => ({
    id,
    create_time: '2027-01-01T08:00:00Z',
    last_use_time,
    current,
  });
  const sessions = [
    session('old', '2027-01-02T08:00:00Z'),
    session('here', '2027-01-01T08:00:00Z', true),
    session('new', '2027-01-03T08:00:00Z'),
    session('newer', '2027-01-03T08:00:00.5Z'),
  ];
  expect(arranged(sessions).map((each) => each.id)).toEqual(['here', 'newer', 'new', 'old']);
});

test('each place shows its name and its last use, and this phone is named as such', async () => {
  const { cloud, secrets } = await elsewhere();
  // A page at a time: the phone in hand, the first signed in, is on the last.
  const paged: Transport = {
    send: (request) =>
      cloud.send(
        request.target.startsWith('/app/v1/account/sessions')
          ? {
              ...request,
              target: `${request.target}${request.target.includes('?') ? '&' : '?'}page_size=1`,
            }
          : request,
      ),
  };
  await open(paged, secrets);
  expect(
    screen.getAllByText(/^(This phone|Pixel 8|Unknown phone|Last used .*)$/).map(content),
  ).toEqual([
    'Unknown phone',
    'This phone',
    'Last used January 1 at 8:03 AM',
    'Unknown phone',
    'Last used January 1 at 8:02 AM',
    'Pixel 8',
    'Last used January 1 at 8:01 AM',
  ]);
  // The phone in hand signs out on the account's page.
  expect(screen.getAllByRole('button', { name: /^Sign out \u2068/ })).toHaveLength(2);
  expect(
    button(/^Sign out \u2068Pixel 8\u2069, last used January 1 at 8:01\sAM$/),
  ).toBeOnTheScreen();
});

/** What a text shows, without the marks around its values, and with plain spaces. */
function content(text: { props: { children?: unknown } }): string {
  return String(text.props.children)
    .replaceAll(/[\u2068\u2069]/g, '')
    .replaceAll(/\s/g, ' ');
}

test('signs out a phone once confirmed, and says so', async () => {
  const { cloud, secrets, api } = await elsewhere();
  await open(cloud, secrets);
  const alert = dialogs();
  await fireEvent.press(button(/^Sign out \u2068Pixel 8/));
  expect(alert).toHaveBeenCalledWith(
    'Sign out there?',
    '\u2068Pixel 8\u2069: using the app there will take signing in again.',
    expect.anything(),
  );
  await press(alert, 'cancel');
  expect(await left(api)).toContain('Pixel 8');
  await press(alert, 'destructive');
  expect(
    await screen.findByRole('status', { name: 'Signed out: \u2068Pixel 8\u2069.' }),
  ).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByText('Pixel 8')).toBeNull());
  expect(await left(api)).toEqual([null, null]);
  expect(screen.getByText('signedIn')).toBeOnTheScreen();
});

test('a phone signed out meanwhile counts as signed out', async () => {
  const { cloud, secrets, api } = await elsewhere();
  await open(cloud, secrets);
  const pixel = (await api.sessions()).sessions.find((session) => session.label === 'Pixel 8')!;
  await api.endSession(pixel.id);
  const alert = dialogs();
  await fireEvent.press(button(/^Sign out \u2068Pixel 8/));
  await press(alert, 'destructive');
  expect(await screen.findByText('Signed out: \u2068Pixel 8\u2069.')).toBeOnTheScreen();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('signs out everywhere else once confirmed, and this phone stays signed in', async () => {
  const { cloud, secrets, api } = await elsewhere();
  await open(cloud, secrets);
  const alert = dialogs();
  await fireEvent.press(everywhere());
  expect(alert).toHaveBeenCalledWith(
    'Sign out everywhere else?',
    'You stay signed in on this phone. Using the app anywhere else will take signing in again.',
    expect.anything(),
  );
  await press(alert, 'destructive');
  expect(
    await screen.findByRole('status', { name: "You're signed out everywhere but on this phone." }),
  ).toBeOnTheScreen();
  expect(await screen.findByText(ONLY)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Sign out/ })).toBeNull();
  expect(await left(api)).toHaveLength(1);
  expect(screen.getByText('signedIn')).toBeOnTheScreen();
});

test('one goes at a time, and a failure says why and keeps the phone in the list', async () => {
  const { cloud, secrets, api } = await elsewhere();
  let answer = () => {};
  const slow: Transport = {
    send: async (request) => {
      if (request.method !== 'DELETE') return cloud.send(request);
      await new Promise<void>((resolve) => (answer = resolve));
      return UNSERVED;
    },
  };
  await open(slow, secrets);
  const alert = dialogs();
  await fireEvent.press(button(/^Sign out \u2068Pixel 8/));
  await press(alert, 'destructive');
  await waitFor(() => expect(button(/^Sign out \u2068Pixel 8/)).toBeBusy());
  expect(button(/^Sign out \u2068Unknown phone/)).toBeDisabled();
  expect(button(/^Sign out \u2068Unknown phone/)).not.toBeBusy();
  expect(everywhere()).toBeDisabled();
  expect(everywhere()).not.toBeBusy();
  await act(async () => answer());
  expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
  expect(screen.getByText('Pixel 8')).toBeOnTheScreen();
  expect(button(/^Sign out \u2068Pixel 8/)).toBeEnabled();
  expect(await left(api)).toContain('Pixel 8');
});

test('an answer lost shows what the cloud then has', async () => {
  const { cloud, secrets } = await elsewhere();
  const lossy: Transport = {
    send: async (request) => {
      const answer = await cloud.send(request);
      return request.method === 'DELETE' ? UNSERVED : answer;
    },
  };
  await open(lossy, secrets);
  const alert = dialogs();
  await fireEvent.press(button(/^Sign out \u2068Pixel 8/));
  await press(alert, 'destructive');
  await waitFor(() => expect(screen.queryByText('Pixel 8')).toBeNull());
});

test('all the others are signed out at once, and only their button says so meanwhile', async () => {
  const { cloud, secrets } = await elsewhere();
  let answer = () => {};
  const slow: Transport = {
    send: async (request) => {
      if (request.method === 'POST' && request.target.endsWith(':deleteOthers')) {
        await new Promise<void>((resolve) => (answer = resolve));
      }
      return cloud.send(request);
    },
  };
  await open(slow, secrets);
  const alert = dialogs();
  await fireEvent.press(everywhere());
  await press(alert, 'destructive');
  await waitFor(() => expect(everywhere()).toBeBusy());
  expect(button(/^Sign out \u2068Pixel 8/)).toBeDisabled();
  expect(button(/^Sign out \u2068Pixel 8/)).not.toBeBusy();
  await act(async () => answer());
  expect(await screen.findByText(ONLY)).toBeOnTheScreen();
});

test.each([
  ['one', /^Sign out \u2068Pixel 8/, 2],
  ['all the others', 'Sign out everywhere else', 1],
])('signed out, %s go from the list though it cannot be read again', async (_, name, unnamed) => {
  const { cloud, secrets } = await elsewhere();
  const { down, transport } = failing(cloud);
  await open(transport, secrets);
  const alert = dialogs();
  down.add('sessions');
  await fireEvent.press(button(name));
  await press(alert, 'destructive');
  expect(await screen.findByRole('status', { name: OUTDATED })).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByText('Pixel 8')).toBeNull());
  expect(screen.getAllByText('Unknown phone')).toHaveLength(unnamed);
  expect(screen.getByText('This phone')).toBeOnTheScreen();
});

test('offline, the places read stay, and none can be signed out', async () => {
  const { cloud, secrets } = await elsewhere();
  await open(cloud, secrets);
  await goOffline();
  expect(screen.getByText('Pixel 8')).toBeOnTheScreen();
  expect(button(/^Sign out \u2068Pixel 8/)).toBeDisabled();
  expect(everywhere()).toBeDisabled();
  await goOnline();
  await waitFor(() => expect(everywhere()).toBeEnabled());
  expect(button(/^Sign out \u2068Pixel 8/)).toBeEnabled();
});

test('a list that could not be read says why, and is read again', async () => {
  const { cloud, secrets } = await signedIn('Linh');
  const { down, transport } = failing(cloud);
  down.add('sessions');
  const queries = untried();
  await renderScreen(
    <Account transport={transport} secrets={secrets} queries={queries}>
      <SessionsScreen />
    </Account>,
  );
  expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
  await goOffline();
  expect(button('Try again')).toBeDisabled();
  await goOnline();
  await waitFor(() => expect(button('Try again')).toBeEnabled());
  down.clear();
  await fireEvent.press(button('Try again'));
  expect(await screen.findByText(ONLY)).toBeOnTheScreen();
});

test('a read that fails later keeps the list, which may be out of date', async () => {
  const { cloud, secrets } = await signedIn('Linh');
  const { down, transport } = failing(cloud);
  const queries = untried();
  await renderScreen(
    <Account transport={transport} secrets={secrets} queries={queries}>
      <SessionsScreen />
    </Account>,
  );
  await screen.findByText(ONLY);
  down.add('sessions');
  await readAgain(queries);
  expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
  expect(screen.getByText('This phone')).toBeOnTheScreen();
});

describe('the studio’s other phones', () => {
  test('sign the test person in there, to sign them out here', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <SimulatedPhonesScreen />
        <SessionsScreen />
      </Account>,
    );
    expect(await screen.findByText(ONLY)).toBeOnTheScreen();
    await waitFor(() => expect(button('Sign in on another phone')).toBeEnabled());
    await fireEvent.press(button('Sign in on another phone'));
    expect(await screen.findByText('Signed in: \u2068Test phone 1\u2069.')).toBeOnTheScreen();
    await fireEvent.press(button('Sign in on another phone'));
    expect(await screen.findByText('Signed in: \u2068Test phone 2\u2069.')).toBeOnTheScreen();
    expect(await screen.findByText('Test phone 2')).toBeOnTheScreen();
    expect((await left(api)).sort()).toEqual(['Test phone 1', 'Test phone 2', null]);
  });

  test('wait for a person signed in', async () => {
    await renderScreen(
      <Account transport={simulatedCloud()}>
        <SimulatedPhonesScreen />
        <Status />
      </Account>,
    );
    expect(await screen.findByText('signedOut')).toBeOnTheScreen();
    expect(screen.getByText(/Sign in first, with an email\.$/)).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
