// SPDX-License-Identifier: MIT
// One person in a home, on the simulated cloud: what each role may do to them, renaming, a name
// changed meanwhile, and removing or leaving, which the phone's own dialog confirms
// first.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { createRef } from 'react';
import { Alert, type AlertButton } from 'react-native';

import type { QueryClient } from '@tanstack/react-query';

import { AddProfileScreen, HomeScreen, PersonScreen } from '@/src/homes';
import { HOMES, membersOf } from '@/src/homes/domain/keys';
import { useHomes, useMembers } from '@/src/homes/services/homes';
import type { Transport } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import { newQueryClient } from '@/src/shared/queries';

import { Account, freshSignIn, signedIn } from '../account/render';
import { goOffline, goOnline, Later, renderScreen, type Opening } from '../render';
import {
  CANNOT_SERVE,
  failing,
  OUTDATED,
  readAgain,
  ROLE_REFUSED,
  sentBefore,
  untried,
} from '../shared/cloud/failing';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: jest.fn(() => true) },
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };

/**
 * Linh's home: Linh the owner, An and Minh members, and Bà a profile. Each person's
 * session, and the member IDs by name.
 */
async function household() {
  const linh = await signedIn('Linh');
  const home = await linh.api.createHome(HOME);
  const people = { an: await signedIn('An', linh.cloud), minh: await signedIn('Minh', linh.cloud) };
  for (const person of Object.values(people)) {
    const { code } = await linh.api.createInvitation(home.id);
    await person.api.acceptInvitation(code);
  }
  await linh.api.addProfile(home.id, 'Bà');
  const id = async (name: string) =>
    (await linh.api.members(home.id)).members.find((member) => member.display_name === name)!;
  return {
    home,
    cloud: linh.cloud,
    sessions: { linh: linh.secrets, an: people.an.secrets, minh: people.minh.secrets },
    api: linh.api,
    apis: { an: people.an.api, minh: people.minh.api },
    /** The person named `name`, as the cloud has them now. */
    person: id,
    member: async (name: string) => (await id(name)).id,
  };
}

type Household = Awaited<ReturnType<typeof household>>;

/** Linh hands her home over to the person named `name`, from another phone. */
async function handOver(at: Household, name: string) {
  await at.api.transferHome(at.home.id, await at.member(name), await freshSignIn('Linh', at.cloud));
}

/** What reads the person's homes under a page: the list of homes, as the stack keeps it. */
function Homes() {
  useHomes();
  return null;
}

/** What reads a home's people under a person's page: the home's page, as the stack keeps it. */
function People({ homeId }: { homeId: string }) {
  useMembers(homeId);
  return null;
}

/** `viewer` looks at the page of the person named `name`, through `transport` if given. */
async function look(
  at: Household,
  viewer: keyof Household['sessions'],
  name: string,
  queries?: QueryClient,
  transport: Transport = at.cloud,
) {
  await renderScreen(
    <Account transport={transport} secrets={at.sessions[viewer]} queries={queries}>
      <PersonScreen homeId={at.home.id} memberId={await at.member(name)} />
    </Account>,
  );
  // What the person is, under their name.
  await screen.findAllByText(/^(Owner|Member|A profile, who does not sign in)$/);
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

describe('what each role is offered', () => {
  test('the owner renames and removes anyone else, and does not leave', async () => {
    const at = await household();
    await look(at, 'linh', 'An');
    expect(screen.getByTestId('person-name')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Remove from the home' })).toBeOnTheScreen();
    await look(at, 'linh', 'Linh');
    expect(screen.getByTestId('person-name')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Remove from the home' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Leave the home' })).toBeNull();
  });

  test('a member renames only themself, and may leave', async () => {
    const at = await household();
    await look(at, 'minh', 'Bà');
    expect(screen.getByRole('header', { name: 'Bà' })).toBeOnTheScreen();
    expect(screen.queryByTestId('person-name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove from the home' })).toBeNull();
    await look(at, 'minh', 'Minh');
    expect(screen.getByTestId('person-name')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Leave the home' })).toBeOnTheScreen();
  });
});

test('offline, every change is faint, and the keyboard saves nothing; the name typed stays', async () => {
  const at = await household();
  const queries = newQueryClient(runtimeSettings().queries);
  await look(at, 'linh', 'An', queries);
  await fireEvent.changeText(screen.getByTestId('person-name'), 'An Bo');
  const changes = () => [
    screen.getByRole('button', { name: 'Save the name' }),
    screen.getByRole('button', { name: 'Remove from the home' }),
  ];
  await goOffline();
  for (const change of changes()) expect(change).toBeDisabled();
  await fireEvent(screen.getByTestId('person-name'), 'submitEditing');
  expect(queries.getMutationCache().getAll()).toEqual([]);
  expect(screen.getByDisplayValue('An Bo')).toBeOnTheScreen();
  await goOnline();
  for (const change of changes()) expect(change).toBeEnabled();
  await screen.unmount();
  await look(at, 'minh', 'Minh');
  await goOffline();
  expect(screen.getByRole('button', { name: 'Leave the home' })).toBeDisabled();
  await goOnline();
  expect(screen.getByRole('button', { name: 'Leave the home' })).toBeEnabled();
});

describe('renaming', () => {
  test('a role taken away while the page is open is said so, not as a change meanwhile', async () => {
    const at = await household();
    await look(at, 'linh', 'Bà');
    // Linh's page still offers the owner's rename once she has handed the home over.
    await handOver(at, 'Minh');
    await fireEvent.changeText(screen.getByTestId('person-name'), 'Bà Nội');
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    expect(await screen.findByText(ROLE_REFUSED)).toBeOnTheScreen();
    expect((await at.person('Bà')).display_name).toBe('Bà');
  });

  test("changes the person's name in the home", async () => {
    const at = await household();
    await look(at, 'linh', 'Minh');
    expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull();
    await fireEvent.changeText(screen.getByTestId('person-name'), '  Minh Anh ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save the name' })).toBeNull());
    // The field shows the new name with TanStack Query's next notice, a tick later. Its raw value:
    // RNTL's matchers trim, and so match what was typed too.
    await waitFor(() => expect(screen.getByTestId('person-name').props.value).toBe('Minh Anh'));
    expect((await at.api.members(at.home.id)).members.map((m) => m.display_name)).toContain(
      'Minh Anh',
    );
  });

  test('a name changed meanwhile is said so, and the change can be saved again', async () => {
    const at = await household();
    await look(at, 'linh', 'Minh');
    const minh = (await at.api.members(at.home.id)).members.find((m) => m.display_name === 'Minh')!;
    await at.api.updateMember(at.home.id, minh.id, { display_name: 'Minh Béo' }, minh.etag);
    await fireEvent.changeText(screen.getByTestId('person-name'), 'Minh Anh');
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    expect(
      await screen.findByText(
        'Someone changed this person meanwhile, and the page shows them as they are now. Save again if you still want your change.',
      ),
    ).toBeOnTheScreen();
    // What the person typed stays, and saving now goes over the name read since.
    expect(screen.getByDisplayValue('Minh Anh')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    await waitFor(async () =>
      expect((await at.api.members(at.home.id)).members.map((m) => m.display_name)).toContain(
        'Minh Anh',
      ),
    );
  });

  test('needs a name', async () => {
    const at = await household();
    await look(at, 'linh', 'Minh');
    await fireEvent.changeText(screen.getByTestId('person-name'), '   ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    // Two selectors after a letter, which only a paste brings: the fault says so.
    await fireEvent.changeText(screen.getByTestId('person-name'), 'Minh\ufe0f\ufe0f');
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    expect(
      screen.getByText('This name contains hidden characters. Type it instead of pasting it.'),
    ).toBeOnTheScreen();
    // Too long without the selectors too: the length is the fault to mend.
    await fireEvent.changeText(screen.getByTestId('person-name'), `${'M'.repeat(101)}\ufe0f\ufe0f`);
    await fireEvent.press(screen.getByRole('button', { name: 'Save the name' }));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
  });
});

describe('removing and leaving', () => {
  test('a removal that the role no longer allows is said so', async () => {
    const at = await household();
    const alert = dialogs();
    await look(at, 'linh', 'Bà');
    // Linh's page still offers the owner's removal once she has handed the home over.
    await handOver(at, 'Minh');
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from the home' }));
    press(alert, 'destructive');
    expect(await screen.findByText(ROLE_REFUSED)).toBeOnTheScreen();
    expect(router.back).not.toHaveBeenCalled();
    expect((await at.person('Bà')).display_name).toBe('Bà');
  });

  test('removing asks first, says what goes, and removes only once agreed', async () => {
    const at = await household();
    const alert = dialogs();
    await look(at, 'linh', 'Bà');
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from the home' }));
    expect(alert).toHaveBeenCalledWith(
      'Remove \u2068Bà\u2069?',
      'The profile is deleted, with what belongs to it in this home.',
      expect.any(Array),
    );
    press(alert, 'cancel');
    expect((await at.api.members(at.home.id)).members).toHaveLength(4);
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from the home' }));
    press(alert, 'destructive');
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(router.replace).not.toHaveBeenCalled();
    expect((await at.api.members(at.home.id)).members.map((m) => m.display_name)).not.toContain(
      'Bà',
    );
  });

  test('a page that a link opened goes to the home after the removal, having no page to go back to', async () => {
    const at = await household();
    const alert = dialogs();
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    await look(at, 'linh', 'Bà');
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from the home' }));
    press(alert, 'destructive');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/homes/${at.home.id}`));
    expect(router.back).not.toHaveBeenCalled();
    expect((await at.api.members(at.home.id)).members).toHaveLength(3);
  });

  test('removing a person with an account says that their account stays', async () => {
    const at = await household();
    const alert = dialogs();
    await look(at, 'linh', 'Minh');
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from the home' }));
    expect(alert.mock.calls[0][1]).toBe(
      'What belongs to them in this home is deleted. Their account and their other homes stay.',
    );
  });

  test('leaving asks first, then leaves the home for the main screen', async () => {
    const at = await household();
    const alert = dialogs();
    const queries = newQueryClient(runtimeSettings().queries);
    await look(at, 'minh', 'Minh', queries);
    await fireEvent.press(screen.getByRole('button', { name: 'Leave the home' }));
    expect(alert.mock.calls[0][0]).toBe('Leave \u2068Nhà Linh\u2069?');
    press(alert, 'destructive');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect((await at.api.members(at.home.id)).members.map((m) => m.display_name)).not.toContain(
      'Minh',
    );
    // The cloud no longer shows the home to Minh, and neither does the cache.
    expect(queries.getQueryData<{ id: string }[]>(HOMES)?.map((home) => home.id)).not.toContain(
      at.home.id,
    );
    expect(queries.getQueryCache().findAll({ queryKey: ['homes', at.home.id] })).toEqual([]);
  });
});

test('a person no longer in the home is said so', async () => {
  const at = await household();
  const ba = await at.member('Bà');
  await at.api.removeMember(at.home.id, ba);
  await renderScreen(
    <Account transport={at.cloud} secrets={at.sessions.linh}>
      <PersonScreen homeId={at.home.id} memberId={ba} />
    </Account>,
  );
  expect(await screen.findByText('This person is no longer in the home.')).toBeOnTheScreen();
});

describe('a read that fails', () => {
  /** Linh looks at Bà's page, through a way to the cloud whose reads fail when told. */
  async function lookAtBa(at: Household, queries = untried()) {
    const cloud = failing(at.cloud);
    await look(at, 'linh', 'Bà', queries, cloud.transport);
    return { ...cloud, queries };
  }

  test('of the people, once the person is shown: they stay, and Refresh reads again', async () => {
    const at = await household();
    const { down, reads, queries } = await lookAtBa(at);
    down.add('members');
    await readAgain(queries);
    // News of a read the person did not ask for: a status, which waits for the reader.
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByTestId('person-name')).toHaveDisplayValue('Bà');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    down.clear();
    const before = reads('members');
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(reads('members')).toBe(before + 1);
  });

  test('of the homes, once the person is shown: the page says so too', async () => {
    const at = await household();
    const { down, reads, queries } = await lookAtBa(at);
    down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByTestId('person-name')).toHaveDisplayValue('Bà');
    down.clear();
    const before = reads('homes');
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(reads('homes')).toBe(before + 1);
  });

  test('of the people, before any: why, and Try again reads them', async () => {
    const at = await household();
    const { down, transport } = failing(at.cloud);
    down.add('members');
    await renderScreen(
      <Account transport={transport} secrets={at.sessions.linh} queries={untried()}>
        <PersonScreen homeId={at.home.id} memberId={await at.member('Bà')} />
      </Account>,
    );
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    await goOffline();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
    down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Bà');
  });

  // Each read the page shows, the homes too: a notice that left one out would say nothing.
  test.each(['members', 'homes'] as const)(
    'of the %s, once a read showed the person gone: that stays, under the notice',
    async (read) => {
      const at = await household();
      const ba = await at.member('Bà');
      const { down, queries } = await lookAtBa(at);
      await at.api.removeMember(at.home.id, ba);
      await readAgain(queries);
      expect(await screen.findByText('This person is no longer in the home.')).toBeOnTheScreen();
      down.add(read);
      await readAgain(queries);
      expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('This person is no longer in the home.')).toBeOnTheScreen();
    },
  );

  test('of the homes, once a read showed the person not in the home: that stays, under the notice', async () => {
    const at = await household();
    const minh = await at.member('Minh');
    const { down, transport } = failing(at.cloud);
    const queries = untried();
    await look(at, 'minh', 'Minh', queries, transport);
    // Linh removes Minh, and a read tells his page.
    await at.api.removeMember(at.home.id, minh);
    await readAgain(queries);
    expect(await screen.findByText('You are not in this home.')).toBeOnTheScreen();
    down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('You are not in this home.')).toBeOnTheScreen();
  });

  test('over a list read before the person was in it: why, not that they left', async () => {
    const at = await household();
    const ba = await at.member('Bà');
    // The people as read a minute ago, before Bà's profile was added.
    const queries = untried();
    const people = (await at.api.members(at.home.id)).members.filter((each) => each.id !== ba);
    queries.setQueryData(membersOf(at.home.id), people, { updatedAt: Date.now() - 60_000 });
    const { down, held, release, transport } = failing(at.cloud);
    held.add('members');
    await renderScreen(
      <Account transport={transport} secrets={at.sessions.linh} queries={queries}>
        <PersonScreen homeId={at.home.id} memberId={ba} />
      </Account>,
    );
    // While the first read is under way, the list from before tells nothing of Bà.
    expect(await screen.findByLabelText('Loading this person')).toBeOnTheScreen();
    expect(screen.queryByText('This person is no longer in the home.')).toBeNull();
    down.add('members');
    await release();
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.queryByText('This person is no longer in the home.')).toBeNull();
    down.clear();
    held.add('members');
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    // The page says that it reads them again.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeBusy());
    await release();
    expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Bà');
  });

  test('over homes read before the person joined the home: why, not that they are not in it', async () => {
    const at = await household();
    // The homes as Minh read them a minute ago, before he joined Linh's.
    const queries = untried();
    queries.setQueryData(HOMES, [], { updatedAt: Date.now() - 60_000 });
    const { down, held, release, transport } = failing(at.cloud);
    held.add('homes');
    await renderScreen(
      <Account transport={transport} secrets={at.sessions.minh} queries={queries}>
        <PersonScreen homeId={at.home.id} memberId={await at.member('Minh')} />
      </Account>,
    );
    // While the first read is under way, the homes from before tell nothing of Linh's.
    expect(await screen.findByLabelText('Loading your homes')).toBeOnTheScreen();
    expect(screen.queryByText('You are not in this home.')).toBeNull();
    down.add('homes');
    await release();
    // The error page's alert: the notice above the page that the old list showed has the same
    // words, from the cache, a moment before the page hears of the failure.
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.queryByText('You are not in this home.')).toBeNull();
    down.clear();
    held.add('homes');
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    // The page says that it reads them again.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeBusy());
    await release();
    expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Minh');
  });

  test('over homes read before the person joined the home: once read, the person', async () => {
    const at = await household();
    const queries = untried();
    queries.setQueryData(HOMES, [], { updatedAt: Date.now() - 60_000 });
    const { held, reads, release, transport } = failing(at.cloud);
    held.add('homes');
    await renderScreen(
      <Account transport={transport} secrets={at.sessions.minh} queries={queries}>
        <PersonScreen homeId={at.home.id} memberId={await at.member('Minh')} />
      </Account>,
    );
    expect(await screen.findByLabelText('Loading your homes')).toBeOnTheScreen();
    expect(screen.queryByText('You are not in this home.')).toBeNull();
    await release();
    expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Minh');
    // The page asked for the read that was under way already, not for another.
    expect(reads('homes')).toBe(1);
  });

  test('over fresh lists without the home or the person: both read again at once', async () => {
    const at = await household();
    const ba = await at.member('Bà');
    // Read a moment ago, before Bà's profile was added, and before Minh joined: fresh lists,
    // which TanStack Query does not read again as a page opens.
    const people = (await at.api.members(at.home.id)).members.filter((each) => each.id !== ba);
    const linhs = newQueryClient(runtimeSettings().queries);
    linhs.setQueryData(membersOf(at.home.id), people);
    await renderScreen(
      <Account transport={at.cloud} secrets={at.sessions.linh} queries={linhs}>
        <PersonScreen homeId={at.home.id} memberId={ba} />
      </Account>,
    );
    expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Bà');
    screen.unmount();
    const minhs = newQueryClient(runtimeSettings().queries);
    minhs.setQueryData(HOMES, []);
    await renderScreen(
      <Account transport={at.cloud} secrets={at.sessions.minh} queries={minhs}>
        <PersonScreen homeId={at.home.id} memberId={await at.member('Minh')} />
      </Account>,
    );
    expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Minh');
  });

  describe.each([
    ['over the list read a minute ago', true],
    ['over no list yet', false],
  ])('%s', (_, cached) => {
    test('opened while a read of the people sent before the person was added is under way: read again', async () => {
      const at = await household();
      const cloud = sentBefore(at.cloud, { read: 'members' });
      const queries = untried();
      // The home's people as read a minute ago, or none yet: the home's page under it reads them.
      if (cached) {
        const people = (await at.api.members(at.home.id)).members;
        queries.setQueryData(membersOf(at.home.id), people, { updatedAt: Date.now() - 60_000 });
      }
      const opening = createRef<Opening>();
      await renderScreen(
        <Account transport={cloud.transport} secrets={at.sessions.linh} queries={queries}>
          <Later under={<People homeId={at.home.id} />} ref={opening} />
        </Account>,
      );
      await waitFor(() => expect(cloud.kept()).toBe(1));
      // Ông's profile is added on another phone, and its page opened, while that read is under way.
      await at.api.addProfile(at.home.id, 'Ông');
      const ong = await at.member('Ông');
      await act(async () =>
        opening.current?.open(<PersonScreen homeId={at.home.id} memberId={ong} />),
      );
      expect(await screen.findByLabelText('Loading this person')).toBeOnTheScreen();
      await cloud.deliver();
      expect(await screen.findByTestId('person-name')).toHaveDisplayValue('Ông');
      expect(screen.queryByText('This person is no longer in the home.')).toBeNull();
    });

    test.each([
      [
        'the page of a person of the home',
        (home: string, member: string) => <PersonScreen homeId={home} memberId={member} />,
        () => screen.findByTestId('person-name'),
      ],
      [
        "the home's screen",
        (home: string) => <HomeScreen homeId={home} />,
        () => screen.findByRole('header', { name: HOME.name }),
      ],
    ])(
      '%s, opened while a read of the homes sent before the person joined is under way: read again',
      async (_, page, shown) => {
        const at = await household();
        const hoa = await signedIn('Hoa', at.cloud);
        const cloud = sentBefore(at.cloud, { read: 'homes' });
        const queries = untried();
        // Hoa's homes as read a minute ago, none, or no list yet: the page under it reads them.
        if (cached) queries.setQueryData(HOMES, [], { updatedAt: Date.now() - 60_000 });
        const opening = createRef<Opening>();
        await renderScreen(
          <Account transport={cloud.transport} secrets={hoa.secrets} queries={queries}>
            <Later under={<Homes />} ref={opening} />
          </Account>,
        );
        await waitFor(() => expect(cloud.kept()).toBe(1));
        // Hoa joins on another phone, and the page opens, while that read is under way.
        await hoa.api.acceptInvitation((await at.api.createInvitation(at.home.id)).code);
        await act(async () => opening.current?.open(page(at.home.id, await at.member('Hoa'))));
        expect(await screen.findByLabelText('Loading your homes')).toBeOnTheScreen();
        await cloud.deliver();
        expect(await shown()).toBeOnTheScreen();
        expect(screen.queryByText('You are not in this home.')).toBeNull();
      },
    );
  });

  test("opened while a read of the homes is under way, a page reads the homes again, not the home's lists", async () => {
    const at = await household();
    const counted = failing(at.cloud);
    const cloud = sentBefore(counted.transport, { read: 'homes' });
    const queries = untried();
    // The home's people as read a minute ago, read again under the page, that read under way too.
    queries.setQueryData(membersOf(at.home.id), [], { updatedAt: Date.now() - 60_000 });
    counted.held.add('members');
    const opening = createRef<Opening>();
    await renderScreen(
      <Account transport={cloud.transport} secrets={at.sessions.linh} queries={queries}>
        <Later
          under={
            <>
              <Homes />
              <People homeId={at.home.id} />
            </>
          }
          ref={opening}
        />
      </Account>,
    );
    await waitFor(() => expect(cloud.kept()).toBe(1));
    expect(counted.reads('members')).toBe(1);
    await act(async () => opening.current?.open(<AddProfileScreen homeId={at.home.id} />));
    await cloud.deliver();
    expect(await screen.findByTestId('profile-name')).toBeOnTheScreen();
    await counted.release();
    // The read of the people under way is neither dropped nor sent again.
    expect(counted.reads('members')).toBe(1);
    expect(queries.getQueryData(membersOf(at.home.id))).toHaveLength(4);
  });
});
