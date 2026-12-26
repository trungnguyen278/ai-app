// SPDX-License-Identifier: MIT
// Signing in, the account, and the header's way to it, on the simulated cloud.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Slot } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { useEffect } from 'react';

import { developmentProvider } from '@/src/account/adapters/development';
import {
  AccountButton,
  AccountScreen,
  MemorySecrets,
  SignInScreen,
  useCloud,
  useSession,
  useWaits,
} from '@/src/account';
import {
  SimulatedCloud,
  Unavailable,
  Unreachable,
  type CloudClient,
  type Transport,
  type Waits,
} from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import { Catalog, CatalogProvider, CATALOGS } from '@/src/shared/catalog';
import { DesignProvider, Text } from '@/src/shared/design';
import { newQueryClient } from '@/src/shared/queries';

import { goOffline, goOnline, renderScreen } from '../render';
import { CANNOT_SERVE, failing, OUTDATED, readAgain, untried } from '../shared/cloud/failing';
import { Account, signedIn, Status } from './render';

/** Signing in until signed in, then the account: as the routes have it. */
function Either() {
  const { state } = useSession();
  return state.status === 'signedIn' ? <AccountScreen /> : <SignInScreen />;
}

const unreachable: Transport = {
  send: async () => {
    throw new Unreachable('offline');
  },
};

async function status(text: string) {
  expect(await screen.findByText(text)).toBeOnTheScreen();
}

/** The session's waits, which it hands to `seen`. */
function Waiting({ seen }: { seen: (waits: Waits) => void }) {
  const waits = useWaits();
  useEffect(() => seen(waits), [seen, waits]);
  return null;
}

/** The cloud as the person's session speaks to it, and the session, handed to `seen`. */
function Speaking({
  seen,
}: {
  seen: (cloud: CloudClient, session: ReturnType<typeof useSession>) => void;
}) {
  const cloud = useCloud();
  const session = useSession();
  useEffect(() => seen(cloud, session), [seen, cloud, session]);
  return null;
}

describe('signing in', () => {
  test('needs a name, and an email that is one, before anything is sent', async () => {
    const send = jest.fn(unreachable.send);
    await renderScreen(
      <Account transport={{ send }}>
        <SignInScreen />
      </Account>,
    );
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    // A selector first, which only a paste brings: the fault says so.
    await fireEvent.changeText(screen.getByTestId('sign-in-name'), '\ufe0fLinh');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      screen.getByText('This name contains hidden characters. Type it instead of pasting it.'),
    ).toBeOnTheScreen();
    // Too long without the selector too: the length is the fault to mend.
    await fireEvent.changeText(screen.getByTestId('sign-in-name'), `\ufe0f${'L'.repeat(101)}`);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('sign-in-name'), 'Linh');
    await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'linh@');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('This is not an email address.')).toBeOnTheScreen();
    expect(screen.queryByText('Type a name of up to 100 characters.')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  test('signs a test person in', async () => {
    const { cloud } = runtimeSettings();
    const simulated = new SimulatedCloud(cloud.simulated, [cloud.client_id]);
    await renderScreen(
      <Account transport={simulated}>
        <SignInScreen />
        <Status />
      </Account>,
    );
    await status('signedOut');
    await fireEvent.changeText(screen.getByTestId('sign-in-name'), 'Linh');
    await fireEvent.changeText(screen.getByTestId('sign-in-email'), ' linh@example.com ');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    await status('signedIn');
  });

  test('a name drops line breaks as it is typed; an email keeps what is typed, and shows without its marks', async () => {
    const { cloud } = runtimeSettings();
    const simulated = new SimulatedCloud(cloud.simulated, [cloud.client_id]);
    await renderScreen(
      <Account transport={simulated}>
        <Either />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('sign-in-name'), 'Linh\r\nAn');
    expect(screen.getByTestId('sign-in-name')).toHaveDisplayValue('LinhAn');
    const email = 'linh\u200f@example.com';
    await fireEvent.changeText(screen.getByTestId('sign-in-email'), email);
    expect(screen.getByTestId('sign-in-email')).toHaveDisplayValue(email);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('header', { name: 'LinhAn' })).toBeOnTheScreen();
    expect(screen.getByText('linh@example.com')).toBeOnTheScreen();
  });

  test('offline, Sign in is faint and the keyboard sends nothing; what was typed stays', async () => {
    const send = jest.fn(unreachable.send);
    await renderScreen(
      <Account transport={{ send }}>
        <SignInScreen />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('sign-in-name'), 'Linh');
    await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'linh@example.com');
    await goOffline();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await fireEvent(screen.getByTestId('sign-in-email'), 'submitEditing');
    expect(screen.getByRole('button', { name: 'Sign in' })).not.toBeBusy();
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('sign-in-email')).toHaveDisplayValue('linh@example.com');
    await goOnline();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    await fireEvent(screen.getByTestId('sign-in-email'), 'submitEditing');
    await waitFor(() => expect(send).toHaveBeenCalled());
  });

  test('says when the cloud cannot be reached, in the phone’s language', async () => {
    await renderScreen(
      <Account transport={unreachable}>
        <SignInScreen />
      </Account>,
      ['vi'],
    );
    await fireEvent.changeText(await screen.findByTestId('sign-in-name'), 'Linh');
    await fireEvent.press(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(
      await screen.findByText('Không kết nối được với cloud. Hãy kiểm tra mạng rồi thử lại.'),
    ).toBeOnTheScreen();
  });

  test('says so when the cloud has ended the session', async () => {
    const { cloud } = await signedIn();
    // A token this cloud never gave: a session ended elsewhere, from the cloud's view.
    const secrets = new MemorySecrets();
    secrets.kept.set('session.simulated', 'x'.repeat(43));
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <Either />
        <Status />
      </Account>,
    );
    await status('signedOut, ended');
    expect(screen.getByText('Your session has ended. Sign in again.')).toBeOnTheScreen();
  });
});

describe('the account', () => {
  test('shows the person, and signs out', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <AccountScreen />
        <Status />
      </Account>,
    );
    expect(await screen.findByRole('header', { name: 'Linh' })).toBeOnTheScreen();
    expect(screen.getByText('linh@example.com')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await status('signedOut');
    // Its refresh token, set apart for its revocation, goes once the cloud has ended it.
    await waitFor(() => expect(secrets.kept.size).toBe(0));
  });

  test("signing out forgets the keys of the person's changes whose outcome is unknown", async () => {
    const { cloud, secrets } = await signedIn('Linh');
    let cannotServe = true;
    const keys: (string | undefined)[] = [];
    const transport: Transport = {
      send: async (request) => {
        if (request.method === 'POST' && request.target === '/app/v1/homes') {
          keys.push(request.headers['idempotency-key']);
          if (cannotServe) return { status: 503, headers: {}, body: new Uint8Array() };
        }
        return cloud.send(request);
      },
    };
    const seen = jest.fn<void, [CloudClient, ReturnType<typeof useSession>]>();
    await renderScreen(
      <Account transport={transport} secrets={secrets}>
        <AccountScreen />
        <Speaking seen={seen} />
        <Status />
      </Account>,
    );
    expect(await screen.findByRole('header', { name: 'Linh' })).toBeOnTheScreen();
    const [client, { session, signIn }] = seen.mock.calls[0];
    const home = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
    expect(await client.createHome(home).catch((error) => error)).toBeInstanceOf(Unavailable);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await status('signedOut');
    cannotServe = false;
    const person = developmentProvider(signIn, { displayName: 'Linh', email: 'linh@example.com' });
    await act(async () => {
      await session.signIn(person);
    });
    await status('signedIn');
    await client.createHome(home);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  test('signing out ends the waits that the cloud asked of the person', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const seen = jest.fn<void, [Waits]>();
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <AccountScreen />
        <Waiting seen={seen} />
        <Status />
      </Account>,
    );
    expect(await screen.findByRole('header', { name: 'Linh' })).toBeOnTheScreen();
    const waits = seen.mock.calls[0][0];
    waits.hold('robot', 'openSetup', { seconds: 60, until: Date.now() + 60_000 });
    expect(waits.on('robot', 'openSetup')).toBeDefined();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await status('signedOut');
    expect(waits.on('robot', 'openSetup')).toBeUndefined();
  });

  test('says when it could not be read, and reads it again', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    let silent = true;
    const flaky: Transport = {
      send: (request) => {
        if (silent && request.target === '/app/v1/account') {
          return Promise.reject(new Unreachable('offline'));
        }
        return cloud.send(request);
      },
    };
    await renderScreen(
      <Account
        transport={flaky}
        secrets={secrets}
        queries={newQueryClient({ retries: 0, stale_time: 0 })}
      >
        <AccountScreen />
      </Account>,
    );
    expect(
      await screen.findByText(
        'The cloud cannot be reached. Check your connection, then try again.',
      ),
    ).toBeOnTheScreen();
    await goOffline();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
    silent = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'Linh' })).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
  });

  test('a read that fails once the person is shown keeps them, and Refresh reads again', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { down, reads, transport } = failing(cloud);
    const queries = untried();
    await renderScreen(
      <Account transport={transport} secrets={secrets} queries={queries}>
        <AccountScreen />
      </Account>,
    );
    await screen.findByRole('header', { name: 'Linh' });
    down.add('account');
    await readAgain(queries);
    // News of a read the person did not ask for: a status, which waits for the reader.
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Linh' })).toBeOnTheScreen();
    expect(screen.getByText('linh@example.com')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    down.clear();
    const before = reads('account');
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(reads('account')).toBe(before + 1);
    expect(screen.getByRole('header', { name: 'Linh' })).toBeOnTheScreen();
  });
});

test('the header’s way to the account shows the first letter of the name, and opens it', async () => {
  const { cloud, secrets } = await signedIn('linh');
  const catalog = new Catalog(
    CATALOGS,
    ['en'],
    () => {},
    () => 'UTC',
  );
  await renderRouter(
    {
      // The catalog above the account's providers, as the strip within them speaks from it.
      _layout: () => (
        <CatalogProvider catalog={catalog}>
          <DesignProvider>
            <Account transport={cloud} secrets={secrets}>
              <Slot />
            </Account>
          </DesignProvider>
        </CatalogProvider>
      ),
      index: () => <AccountButton />,
      account: () => <Text>The account</Text>,
    },
    { initialUrl: '/' },
  );
  const link = await screen.findByRole('link', { name: 'Account' });
  // The letter only shows: screen readers hear the link's name.
  expect(await screen.findByText('L', { includeHiddenElements: true })).toBeOnTheScreen();
  await fireEvent.press(link);
  expect(await screen.findByText('The account')).toBeOnTheScreen();
  expect(screen).toHavePathname('/account');
});
