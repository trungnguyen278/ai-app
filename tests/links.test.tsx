// SPDX-License-Identifier: MIT
// The links that the phone gives the app: the one that starts it, and those that come while it is
// open. Each goes the way it does on a phone, through Expo Router's reading of the system's link,
// not through router.push.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import Constants from 'expo-constants';
import { renderRouter } from 'expo-router/testing-library';

import * as connection from '@/src/shared/cloud/connect';

import { signedIn, simulatedCloud } from './account/render';

// The first render of the router loads every route, which can take a busy machine longer than
// Jest's 5 seconds.
jest.setTimeout(15_000);

/**
 * The phone's side of expo-linking, which Expo Router reads: the link that started the app
 * (`getLinkingURL`, on iOS, which Jest runs as), and the links that come later (`addEventListener`).
 * Expo Router's testing library stands in for expo-linking with an object that hears no link; the
 * router reads it at its first render, so this file fills it in first.
 */
const phone = {
  opened: null as string | null,
  listeners: new Set<(event: { url: string }) => void>(),
};
Object.assign(jest.requireMock<Record<string, unknown>>('expo-linking'), {
  getLinkingURL: () => phone.opened,
  addEventListener: (_type: 'url', listener: (event: { url: string }) => void) => {
    phone.listeners.add(listener);
    return { remove: () => phone.listeners.delete(listener) };
  },
});

beforeEach(() => {
  phone.opened = null;
});

// The cloud a test holds goes back to the app's own.
afterEach(() => jest.restoreAllMocks());

const SCHEME = Constants.expoConfig!.scheme as string;

/** An invitation's two links: the app's own, which the cloud's page opens, and the cloud's page. */
const FORMS: [string, (code: string) => string][] = [
  ["the app's own link", (code) => `${SCHEME}://join#${code}`],
  ["the cloud's link", (code) => `https://cloud.example.com/join#${code}`],
];

/** A name as a message holds it: between the isolating marks of MessageFormat 2. */
function isolated(name: string): string {
  return `${String.fromCodePoint(0x2068)}${name}${String.fromCodePoint(0x2069)}`;
}

/** The app on the cloud of a test, where `name` has a home and has invited someone into it. */
async function invitedBy(name: string, cloud = simulatedCloud()) {
  jest.spyOn(connection, 'cloudTransport').mockReturnValue(cloud);
  const inviter = await signedIn(name, cloud);
  const home = await inviter.api.createHome({
    name: `Nhà ${name}`,
    time_zone: 'Asia/Ho_Chi_Minh',
    languages: ['vi'],
  });
  const { code } = await inviter.api.createInvitation(home.id);
  return { cloud, code };
}

/** The app as the phone starts it: from `link`, or from its icon. */
async function start(link: string | null = null) {
  phone.opened = link;
  // Without a location, the router asks the phone for the link that started the app.
  return renderRouter('app', { initialUrl: null });
}

/** A link that the phone gives the app while it is open. */
async function receive(url: string) {
  await act(async () => {
    for (const listener of phone.listeners) listener({ url });
  });
}

/** Sign in as Minh, on the screen that asks. */
async function signIn() {
  await fireEvent.changeText(await screen.findByTestId('sign-in-name'), 'Minh');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

describe.each(FORMS)('%s', (_, linkOf) => {
  test('starts the app on its invitation, which waits for the sign-in', async () => {
    const { code } = await invitedBy('Linh');
    const app = await start(linkOf(code));
    expect(await screen.findByRole('header', { name: 'You have an invitation' })).toBeOnTheScreen();
    expect(app.getPathname()).toBe('/join');
    await signIn();
    expect(await screen.findByText(`${isolated('Linh')} invites you to join`)).toBeOnTheScreen();
    expect(app.getPathname()).toBe('/join');
  });

  test('opens its invitation in the app already open', async () => {
    const { code } = await invitedBy('Linh');
    const app = await start();
    await signIn();
    await screen.findByRole('header', { name: 'Welcome' });
    await receive(linkOf(code));
    expect(await screen.findByText(`${isolated('Linh')} invites you to join`)).toBeOnTheScreen();
    expect(app.getPathname()).toBe('/join');
  });
});

test('another invitation, while the first is open, replaces it', async () => {
  const { cloud, code: first } = await invitedBy('Linh');
  const { code: second } = await invitedBy('An', cloud);
  await start(`${SCHEME}://join#${first}`);
  await signIn();
  expect(await screen.findByText(`${isolated('Linh')} invites you to join`)).toBeOnTheScreen();
  await receive(`${SCHEME}://join#${second}`);
  expect(await screen.findByText(`${isolated('An')} invites you to join`)).toBeOnTheScreen();
  expect(screen.queryByText(`${isolated('Linh')} invites you to join`)).toBeNull();
});

test('a link without a code opens the form for one, with no error', async () => {
  await invitedBy('Linh');
  const app = await start(`${SCHEME}://join`);
  await signIn();
  expect(await screen.findByTestId('invitation-link')).toBeOnTheScreen();
  expect(screen.queryByText('This is not an invitation link.')).toBeNull();
  expect(app.getPathname()).toBe('/join');
});

test('a link with a broken code says so, on the form for another', async () => {
  await invitedBy('Linh');
  await start(`${SCHEME}://join#broken`);
  await signIn();
  expect(await screen.findByText('This is not an invitation link.')).toBeOnTheScreen();
  expect(screen.getByTestId('invitation-link')).toBeOnTheScreen();
});

// The development app's studio opens signed out too, so that the link alone decides the page.
test('a link to another page starts the app on that page', async () => {
  const app = await start(`${SCHEME}://studio/colors`);
  await waitFor(() => expect(app.getPathname()).toBe('/studio/colors'));
  expect(screen.queryByRole('header', { name: 'Sign in' })).toBeNull();
});

test('a link to another page, while the app is open, opens that page', async () => {
  await invitedBy('Linh');
  const app = await start();
  await signIn();
  await screen.findByRole('header', { name: 'Welcome' });
  await receive(`${SCHEME}://account`);
  expect(await screen.findByRole('header', { name: 'Minh' })).toBeOnTheScreen();
  expect(app.getPathname()).toBe('/account');
});

test('a link to the sign-in, while signed in, leads to the home page', async () => {
  await invitedBy('Linh');
  const app = await start();
  await signIn();
  await screen.findByRole('header', { name: 'Welcome' });
  await receive(`${SCHEME}://account`);
  await screen.findByRole('header', { name: 'Minh' });
  await receive(`${SCHEME}://sign-in`);
  await waitFor(() => expect(app.getPathname()).toBe('/'));
  expect(await screen.findByRole('header', { name: 'Welcome' })).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Sign in' })).toBeNull();
});
