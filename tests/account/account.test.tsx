// SPDX-License-Identifier: MIT
// Changing the person's name and their languages, on the simulated cloud.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AccountScreen, LanguagesScreen, type MemorySecrets } from '@/src/account';
import { ACCOUNT } from '@/src/account/domain/keys';
import { addable, movedUp } from '@/src/account/domain/languages';
import type { CloudRequest, CloudResponse, Transport } from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

import { goOffline, goOnline, renderScreen } from '../render';
import {
  CANNOT_SERVE,
  failing,
  heard,
  OUTDATED,
  readAgain,
  UNSERVED,
  untried,
} from '../shared/cloud/failing';
import { Account, signedIn, Status } from './render';

const CHANGED =
  'Your account was changed somewhere else meanwhile. Try again if you still want your change.';

/** What `cloud` is asked to change, which `answer` may answer in its place. */
function changes(
  cloud: Transport,
  answer: (request: CloudRequest) => Promise<CloudResponse> = (request) => cloud.send(request),
) {
  const sent: CloudRequest[] = [];
  const transport: Transport = {
    send: (request) => {
      if (request.method !== 'PATCH') return cloud.send(request);
      sent.push(request);
      return answer(request);
    },
  };
  return { sent, transport };
}

/** The account's page, once it shows the person. */
async function open(transport: Transport, secrets: MemorySecrets) {
  await renderScreen(
    <Account transport={transport} secrets={secrets}>
      <AccountScreen />
    </Account>,
  );
  await screen.findByTestId('account-name');
}

/** The page of the person's languages, once it shows them. */
async function openLanguages(transport: Transport, secrets: MemorySecrets) {
  await renderScreen(
    <Account transport={transport} secrets={secrets}>
      <LanguagesScreen />
    </Account>,
  );
  await screen.findByRole('header', { name: 'Add a language' });
}

const button = (name: string) => screen.getByRole('button', { name });

/**
 * A change has ended, which enabled `name`, and the page has the account read since, whose ETag
 * the next change goes with: the cache tells of it in a timer of its own, which the end of a
 * change can show before.
 */
async function ended(name: string) {
  await waitFor(() => expect(button(name)).toBeEnabled());
  await heard();
}

/** The buttons that move a language up or remove it, and those that add one, in their order. */
const offers = () =>
  screen
    .getAllByRole('button')
    .map((each) => String(each.props.accessibilityLabel).replaceAll(/[\u2068\u2069]/g, ''));

describe('the name', () => {
  test('is saved trimmed, once it is another', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    const { sent, transport } = changes(cloud);
    await open(transport, secrets);
    expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull();
    await fireEvent.changeText(screen.getByTestId('account-name'), ' Linh ');
    expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull();
    await fireEvent.changeText(screen.getByTestId('account-name'), '  Linh Trần ');
    await fireEvent.press(button('Save the name'));
    await waitFor(() => expect(screen.getByTestId('account-name').props.value).toBe('Linh Trần'));
    expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull();
    expect((await api.account()).display_name).toBe('Linh Trần');
    // By the app, whose check of a name is of what it sends: the cloud trims too.
    expect(JSON.parse(sent[0].body ?? '')).toMatchObject({
      display_name: 'Linh Trần',
    });
  });

  test('that the cloud would refuse is not sent, and the field says why', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { sent, transport } = changes(cloud);
    await open(transport, secrets);
    await fireEvent.changeText(screen.getByTestId('account-name'), ' ');
    await fireEvent.press(button('Save the name'));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('account-name'), '\ufe0fLinh');
    await fireEvent.press(button('Save the name'));
    expect(
      screen.getByText('This name contains hidden characters. Type it instead of pasting it.'),
    ).toBeOnTheScreen();
    expect(sent).toHaveLength(0);
  });

  test('changed on another phone meanwhile is said so, and can be saved again', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    await open(cloud, secrets);
    await api.updateAccount({ display_name: 'Linh Béo' }, (await api.account()).etag);
    await fireEvent.changeText(screen.getByTestId('account-name'), 'Linh Trần');
    await fireEvent.press(button('Save the name'));
    expect(await screen.findByRole('alert', { name: CHANGED })).toBeOnTheScreen();
    expect(screen.getByTestId('account-name').props.value).toBe('Linh Trần');
    expect((await api.account()).display_name).toBe('Linh Béo');
    // Saved again, it goes over the account as read since.
    await ended('Save the name');
    await fireEvent.press(button('Save the name'));
    await waitFor(async () => expect((await api.account()).display_name).toBe('Linh Trần'));
    await waitFor(() => expect(screen.queryByText(CHANGED)).toBeNull());
  });

  test('whose answer is lost shows as the cloud has it: made, nothing is said to have failed', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { transport } = changes(cloud, async (request) => {
      await cloud.send(request);
      return UNSERVED;
    });
    await open(transport, secrets);
    await fireEvent.changeText(screen.getByTestId('account-name'), 'Linh Trần');
    await fireEvent.press(button('Save the name'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull());
    expect(screen.getByTestId('account-name').props.value).toBe('Linh Trần');
    expect(screen.queryByText(CANNOT_SERVE)).toBeNull();
  });

  test('that could not be saved says why, and stays to be saved', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { transport } = changes(cloud, async () => UNSERVED);
    await open(transport, secrets);
    await fireEvent.changeText(screen.getByTestId('account-name'), 'Linh Trần');
    await fireEvent.press(button('Save the name'));
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.getByTestId('account-name').props.value).toBe('Linh Trần');
    expect(button('Save the name')).toBeEnabled();
  });

  test('saved shows though the account cannot be read again', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { down, transport } = failing(cloud);
    await renderScreen(
      <Account transport={transport} secrets={secrets} queries={untried()}>
        <AccountScreen />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('account-name'), 'Linh Trần');
    down.add('account');
    await fireEvent.press(button('Save the name'));
    expect(await screen.findByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull());
    expect(screen.getByTestId('account-name').props.value).toBe('Linh Trần');
  });

  test('changed as the person signs out leaves nothing of them on the phone', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    let answer = () => {};
    const { sent, transport } = changes(cloud, async (request) => {
      const changed = await cloud.send(request);
      await new Promise<void>((resolve) => (answer = resolve));
      return changed;
    });
    const queries = untried();
    await renderScreen(
      <Account transport={transport} secrets={secrets} queries={queries}>
        <AccountScreen />
        <Status />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('account-name'), 'Linh Trần');
    await fireEvent.press(button('Save the name'));
    await waitFor(() => expect(sent).toHaveLength(1));
    await fireEvent.press(button('Sign out'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedOut'));
    await act(async () => answer());
    await heard();
    expect(queries.getQueryData(ACCOUNT)).toBeUndefined();
  });

  test('offline, is kept and not sent, by the button or the keyboard', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { sent, transport } = changes(cloud);
    await open(transport, secrets);
    await fireEvent.changeText(screen.getByTestId('account-name'), 'Linh Trần');
    await goOffline();
    expect(button('Save the name')).toBeDisabled();
    await fireEvent(screen.getByTestId('account-name'), 'submitEditing');
    await goOnline();
    await waitFor(() => expect(button('Save the name')).toBeEnabled());
    expect(sent).toHaveLength(0);
    await fireEvent(screen.getByTestId('account-name'), 'submitEditing');
    await waitFor(() => expect(sent).toHaveLength(1));
  });
});

test('the account names each way to sign in, one the app does not know too', async () => {
  const { cloud, secrets } = await signedIn('Linh');
  const identities = ['google', 'apple', 'development', 'constructor'].map((provider, index) => ({
    id: `01a190f9-0000-7a1c-9b2e-4d7f6a1b2c3${index}`,
    provider,
    create_time: '2027-01-01T08:00:00Z',
    ...(provider === 'google' ? { email: 'linh.g\u200f@example.com' } : {}),
  }));
  const transport: Transport = {
    send: async (request) => {
      const answer = await cloud.send(request);
      if (request.target !== '/app/v1/account') return answer;
      const account = JSON.parse(new TextDecoder().decode(answer.body)) as App.Account;
      return {
        ...answer,
        body: new TextEncoder().encode(JSON.stringify({ ...account, identities })),
      };
    },
  };
  await open(transport, secrets);
  expect(screen.getByRole('header', { name: 'How you sign in' })).toBeOnTheScreen();
  for (const name of ['Google', 'Apple', 'Test person', 'Another provider']) {
    expect(screen.getByText(name)).toBeOnTheScreen();
  }
  expect(screen.getByText('linh.g@example.com')).toBeOnTheScreen();
});

test('the account shows the language it prefers most', async () => {
  const { cloud, secrets, api } = await signedIn('Linh');
  await api.updateAccount({ languages: ['vi', 'en'] }, (await api.account()).etag);
  await open(cloud, secrets);
  expect(
    screen.getByRole('link', { name: '\u2068Languages\u2069, \u2068Vietnamese\u2069' }),
  ).toBeOnTheScreen();
});

describe('the languages', () => {
  test('are added, moved and removed, each as the cloud then has them', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    await openLanguages(cloud, secrets);
    expect(screen.getByText(/^The cloud writes to you in the first of these/)).toBeOnTheScreen();
    expect(screen.getByText('None chosen yet')).toBeOnTheScreen();
    expect(offers()).toEqual([
      'English, add to your languages',
      'Vietnamese, add to your languages',
    ]);

    await fireEvent.press(button('\u2068English\u2069, add to your languages'));
    expect(
      await screen.findByRole('status', { name: 'Your languages are saved.' }),
    ).toBeOnTheScreen();
    await ended('Remove \u2068English\u2069');
    expect(screen.queryByText('None chosen yet')).toBeNull();
    expect((await api.account()).languages).toEqual(['en']);
    // The first has nowhere to go up to.
    expect(offers()).toEqual(['Remove English', 'Vietnamese, add to your languages']);

    await fireEvent.press(button('\u2068Vietnamese\u2069, add to your languages'));
    await waitFor(async () => expect((await api.account()).languages).toEqual(['en', 'vi']));
    await ended('Move up \u2068Vietnamese\u2069');
    expect(offers()).toEqual(['Remove English', 'Move up Vietnamese', 'Remove Vietnamese']);
    expect(screen.queryByRole('header', { name: 'Add a language' })).toBeNull();

    await fireEvent.press(button('Move up \u2068Vietnamese\u2069'));
    await waitFor(async () => expect((await api.account()).languages).toEqual(['vi', 'en']));
    await ended('Remove \u2068English\u2069');
    await fireEvent.press(button('Remove \u2068English\u2069'));
    await waitFor(async () => expect((await api.account()).languages).toEqual(['vi']));
  });

  test('show their region, or their tag for one the app cannot name', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    await api.updateAccount({ languages: ['vi-VN', 'fr-CA'] }, (await api.account()).etag);
    await openLanguages(cloud, secrets);
    expect(screen.getByText('\u2068Vietnamese\u2069 (\u2068vi-VN\u2069)')).toBeOnTheScreen();
    expect(screen.getByText('fr-CA')).toBeOnTheScreen();
    // Vietnamese is there already, whatever its region.
    expect(offers()).toContain('English, add to your languages');
    expect(offers()).not.toContain('Vietnamese, add to your languages');
  });

  test('a change shows while it is asked, and no other goes with it, a name either', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    let answer = () => {};
    const { sent, transport } = changes(cloud, async (request) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return cloud.send(request);
    });
    await renderScreen(
      <Account transport={transport} secrets={secrets}>
        <AccountScreen />
        <LanguagesScreen />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('account-name'), 'Linh Trần');
    await fireEvent.press(button('\u2068Vietnamese\u2069, add to your languages'));
    await waitFor(() => expect(button('Remove \u2068Vietnamese\u2069')).toBeDisabled());
    expect(button('\u2068English\u2069, add to your languages')).toBeDisabled();
    expect(button('Save the name')).toBeDisabled();
    await fireEvent(screen.getByTestId('account-name'), 'submitEditing');
    expect(sent).toHaveLength(1);
    await act(async () => answer());
    await ended('Save the name');
    expect(button('Remove \u2068Vietnamese\u2069')).toBeEnabled();
    // The account's page says the most preferred.
    expect(
      screen.getByRole('link', { name: '\u2068Languages\u2069, \u2068Vietnamese\u2069' }),
    ).toBeOnTheScreen();
  });

  test('changed on another phone meanwhile are said so, and are the cloud’s again', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    await openLanguages(cloud, secrets);
    await api.updateAccount({ languages: ['vi'] }, (await api.account()).etag);
    await fireEvent.press(button('\u2068English\u2069, add to your languages'));
    expect(await screen.findByRole('alert', { name: CHANGED })).toBeOnTheScreen();
    await waitFor(() =>
      expect(offers()).toEqual(['Remove Vietnamese', 'English, add to your languages']),
    );
    await fireEvent.press(button('\u2068English\u2069, add to your languages'));
    await waitFor(async () => expect((await api.account()).languages).toEqual(['vi', 'en']));
    await waitFor(() => expect(screen.queryByText(CHANGED)).toBeNull());
  });

  test('stay when a later read fails, and the page says that they may be out of date', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const { down, transport } = failing(cloud);
    const queries = untried();
    await renderScreen(
      <Account transport={transport} secrets={secrets} queries={queries}>
        <LanguagesScreen />
      </Account>,
    );
    await screen.findByText('None chosen yet');
    down.add('account');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByText('None chosen yet')).toBeOnTheScreen();
  });

  test('offline, stay as they were read, and none can be changed', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    await api.updateAccount({ languages: ['vi'] }, (await api.account()).etag);
    await openLanguages(cloud, secrets);
    await goOffline();
    expect(screen.getByText('Vietnamese')).toBeOnTheScreen();
    expect(button('Remove \u2068Vietnamese\u2069')).toBeDisabled();
    expect(button('\u2068English\u2069, add to your languages')).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(button('Remove \u2068Vietnamese\u2069')).toBeEnabled());
  });

  test('a full list takes no more, and a move passes one language', () => {
    const nine = ['de', 'es', 'fr', 'it', 'ja', 'ko', 'pt', 'ru', 'th'];
    expect(addable(nine)).toEqual(['en', 'vi']);
    expect(addable([...nine, 'zh'])).toEqual([]);
    expect(movedUp(['de', 'es', 'fr'], 2)).toEqual(['de', 'fr', 'es']);
  });
});
