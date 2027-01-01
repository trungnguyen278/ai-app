// SPDX-License-Identifier: MIT
// The homes' screens, on the simulated cloud: the welcome of a new owner, one home and its
// people, and a new home made from the phone's time zone and languages.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { withRepeat } from 'react-native-reanimated';

import {
  AddProfileScreen,
  CreateHomeScreen,
  HomeScreen,
  HomesScreen,
  InviteScreen,
} from '@/src/homes';
import { HOMES } from '@/src/homes/domain/keys';
import { runtimeSettings } from '@/src/shared/config';
import { newQueryClient } from '@/src/shared/queries';

import { Account, freshSignIn, signedIn } from '../account/render';
import { goOffline, goOnline, renderScreen } from '../render';
import { CANNOT_SERVE, failing, OUTDATED, readAgain, untried } from '../shared/cloud/failing';

jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return { __esModule: true, ...actual, withRepeat: jest.fn(actual.withRepeat) };
});

// The phone: in Vietnam, in Vietnamese, then English.
jest.mock('expo-localization', () => ({
  ...jest.requireActual('expo-localization'),
  getCalendars: () => [{ timeZone: 'Asia/Ho_Chi_Minh' }],
  getLocales: () => [{ languageTag: 'vi-VN' }, { languageTag: 'en-US' }, { languageTag: 'vi-VN' }],
}));

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] };
const INVITATIONS = 'Invitations not yet used';
const REFRESH = { name: 'Refresh' };
const RETRY = { name: 'Try again' };

test.each([
  [['vi', 'en'], 'Chào mừng bạn', 'Tạo một nhà', 'Tham gia một nhà'],
  [['en'], 'Welcome', 'Create a home', 'Join a home'],
])(
  'in %j, a person with no home is welcomed, and offered to make one or join one',
  async (languages, welcome, create, join) => {
    const { cloud, secrets } = await signedIn();
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <HomeScreen />
      </Account>,
      languages,
    );
    expect(await screen.findByRole('header', { name: welcome })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: create })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: join })).toBeOnTheScreen();
  },
);

test("the robot's light breathes, for the eyes only", async () => {
  const { cloud, secrets } = await signedIn();
  await renderScreen(
    <Account transport={cloud} secrets={secrets}>
      <HomeScreen />
    </Account>,
  );
  await screen.findByRole('header', { name: 'Welcome' });
  expect(screen.getByTestId('home-light', { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByTestId('home-light')).toBeNull();
  expect(withRepeat).toHaveBeenCalled();
});

test("a home shows its name, the person's role, and its people", async () => {
  const { cloud, secrets, api } = await signedIn('Linh');
  const home = await api.createHome(HOME);
  await api.addProfile(home.id, 'Bà');
  await renderScreen(
    <Account transport={cloud} secrets={secrets}>
      <HomeScreen homeId={home.id} />
    </Account>,
  );
  expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  // MF2 isolates the name within the text, as it does every value.
  expect(await screen.findByText('\u2068Linh\u2069 (you)')).toBeOnTheScreen();
  expect(screen.getAllByText('Owner')).toHaveLength(2);
  expect(screen.getByText('Bà')).toBeOnTheScreen();
  expect(screen.getByText('A profile, who does not sign in')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Create or join a home' })).toBeOnTheScreen();
});

test('with more than one home, the main screen leads to the others', async () => {
  const { cloud, secrets, api } = await signedIn('Linh');
  await api.createHome(HOME);
  await api.createHome({ ...HOME, name: 'Nhà quê' });
  await renderScreen(
    <Account transport={cloud} secrets={secrets}>
      <HomeScreen />
    </Account>,
  );
  expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Your other homes' })).toBeOnTheScreen();
});

// Since the app API 1.18 the owner alone invites, adds profiles and sees the invitations
// (ai-platform ADR-0028).
test('a member sees the people, but neither invites, adds a profile, nor sees the invitations', async () => {
  const linh = await signedIn('Linh');
  const minh = await signedIn('Minh', linh.cloud);
  const home = await linh.api.createHome(HOME);
  await minh.api.acceptInvitation((await linh.api.createInvitation(home.id)).code);
  await linh.api.createInvitation(home.id);
  await renderScreen(
    <Account transport={linh.cloud} secrets={minh.secrets}>
      <HomeScreen homeId={home.id} />
    </Account>,
  );
  expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  // Linh, the owner, among the people.
  expect(await screen.findByText('Owner')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Invite someone' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add a profile' })).toBeNull();
  expect(screen.queryByText('Invitations not yet used')).toBeNull();
});

describe('a new home', () => {
  test("starts as the person's own home, with the phone's time zone and languages", async () => {
    const { cloud, secrets } = await signedIn('Linh');
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <CreateHomeScreen />
      </Account>,
    );
    expect(await screen.findByDisplayValue("Linh's home")).toBeOnTheScreen();
    expect(screen.getByText('Asia/Ho_Chi_Minh')).toBeOnTheScreen();
    expect(
      screen.getByText(
        '\u2068Vietnamese\u2069 (\u2068vi-VN\u2069), \u2068English\u2069 (\u2068en-US\u2069)',
      ),
    ).toBeOnTheScreen();
  });

  test('needs a name', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <CreateHomeScreen />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('home-name'), '   ');
    await fireEvent.press(screen.getByRole('button', { name: 'Create the home' }));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
    // A selector first, which only a paste brings: the fault says so.
    await fireEvent.changeText(screen.getByTestId('home-name'), '\ufe0fNhà Linh');
    await fireEvent.press(screen.getByRole('button', { name: 'Create the home' }));
    expect(
      screen.getByText('This name contains hidden characters. Type it instead of pasting it.'),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Type a name of up to 100 characters.')).toBeNull();
    // Too long without the selector too: the length is the fault to mend.
    await fireEvent.changeText(screen.getByTestId('home-name'), `\ufe0f${'N'.repeat(101)}`);
    await fireEvent.press(screen.getByRole('button', { name: 'Create the home' }));
    expect(screen.getByText('Type a name of up to 100 characters.')).toBeOnTheScreen();
  });

  test('offline, Create the home is faint, and the keyboard creates nothing; the name stays', async () => {
    const { cloud, secrets } = await signedIn('Linh');
    const queries = newQueryClient(runtimeSettings().queries);
    await renderScreen(
      <Account transport={cloud} secrets={secrets} queries={queries}>
        <CreateHomeScreen />
      </Account>,
    );
    await fireEvent.changeText(await screen.findByTestId('home-name'), 'Nhà Linh');
    await goOffline();
    expect(screen.getByRole('button', { name: 'Create the home' })).toBeDisabled();
    await fireEvent(screen.getByTestId('home-name'), 'submitEditing');
    expect(queries.getMutationCache().getAll()).toEqual([]);
    expect(screen.getByDisplayValue('Nhà Linh')).toBeOnTheScreen();
    await goOnline();
    expect(screen.getByRole('button', { name: 'Create the home' })).toBeEnabled();
  });

  test('says when the person is in as many homes as they may be', async () => {
    const { cloud, secrets, api } = await signedIn('Linh');
    for (let count = 0; count < runtimeSettings().cloud.simulated.homes_per_account; count++) {
      await api.createHome({ ...HOME, name: `Nhà ${count}` });
    }
    await renderScreen(
      <Account transport={cloud} secrets={secrets}>
        <CreateHomeScreen />
      </Account>,
    );
    await screen.findByDisplayValue("Linh's home");
    await fireEvent.press(screen.getByRole('button', { name: 'Create the home' }));
    expect(
      await screen.findByText('You are in as many homes as an account may be.'),
    ).toBeOnTheScreen();
  });
});

describe('a read that fails', () => {
  /**
   * Linh's home, with Bà's profile and an invitation not yet used, on a way to the cloud whose
   * reads fail when told.
   */
  async function linhsHome() {
    const linh = await signedIn('Linh');
    const home = await linh.api.createHome(HOME);
    await linh.api.addProfile(home.id, 'Bà');
    await linh.api.createInvitation(home.id);
    return { ...linh, home, ...failing(linh.cloud) };
  }

  /** Linh looks at `screen`, through the way to the cloud of `at`, with `queries`. */
  async function look(
    at: Pick<Awaited<ReturnType<typeof linhsHome>>, 'transport' | 'secrets'>,
    page: ReactElement,
    queries = untried(),
  ) {
    await renderScreen(
      <Account transport={at.transport} secrets={at.secrets} queries={queries}>
        {page}
      </Account>,
    );
    return queries;
  }

  test('of the homes, once the home is shown: it stays, and Refresh reads them again', async () => {
    const at = await linhsHome();
    const queries = await look(at, <HomeScreen homeId={at.home.id} />);
    await screen.findByText('Bà');
    at.down.add('homes');
    await readAgain(queries);
    // News of a read the person did not ask for: a status, which waits for the reader.
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    at.down.clear();
    const before = at.reads('homes');
    await fireEvent.press(screen.getByRole('button', REFRESH));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(at.reads('homes')).toBe(before + 1);
    expect(screen.getByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  });

  test('of the homes, once a read showed none in place of the one left: why, not the welcome', async () => {
    const linh = await signedIn('Linh');
    const an = await signedIn('An', linh.cloud);
    const ans = await an.api.createHome({ ...HOME, name: 'Nhà An' });
    await linh.api.acceptInvitation((await an.api.createInvitation(ans.id)).code);
    const at = { ...linh, ...failing(linh.cloud) };
    const queries = await look(at, <HomeScreen homeId={ans.id} />);
    expect(await screen.findByRole('header', { name: 'Nhà An' })).toBeOnTheScreen();
    const member = (await an.api.members(ans.id)).members.find((each) => !each.current);
    await an.api.removeMember(ans.id, member!.id);
    await readAgain(queries);
    expect(await screen.findByRole('header', { name: 'Welcome' })).toBeOnTheScreen();
    at.down.add('homes');
    await readAgain(queries);
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Welcome' })).toBeNull();
  });

  test('over a list read before the home was in it, given to the screen open: why', async () => {
    const at = await linhsHome();
    const an = await signedIn('An', at.cloud);
    const ans = await an.api.createHome({ ...HOME, name: 'Nhà An' });
    const queries = await look(at, <HomeScreen homeId={at.home.id} />);
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
    // Linh joins An's home, and the screen open is given it, over the homes read before.
    await at.api.acceptInvitation((await an.api.createInvitation(ans.id)).code);
    at.down.add('homes');
    await screen.rerender(
      <Account transport={at.transport} secrets={at.secrets} queries={queries}>
        <HomeScreen homeId={ans.id} />
      </Account>,
    );
    await readAgain(queries);
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Nhà Linh' })).toBeNull();
  });

  test('of the invitations of a home gone: none of its failure on the home shown instead', async () => {
    const at = await linhsHome();
    const an = await signedIn('An', at.cloud);
    const ans = await an.api.createHome({ ...HOME, name: 'Nhà An' });
    await at.api.acceptInvitation((await an.api.createInvitation(ans.id)).code);
    // An hands his home over to Linh, who sees its invitations as its owner, and leaves it.
    const { members } = await an.api.members(ans.id);
    const linh = members.find((each) => !each.current)!;
    const own = members.find((each) => each.current)!;
    await an.api.transferHome(ans.id, linh.id, await freshSignIn('An', at.cloud));
    await an.api.removeMember(ans.id, own.id);
    at.down.add('invitations');
    const queries = await look(at, <HomeScreen homeId={ans.id} />);
    expect(await screen.findByRole('header', { name: 'Nhà An' })).toBeOnTheScreen();
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    // Linh deletes it from another phone, and the screen shows her own home, whose invitations
    // are being read.
    await at.api.deleteHome(ans.id, await freshSignIn('Linh', at.cloud));
    at.down.clear();
    at.held.add('invitations');
    // Read again without waiting for the reads, which wait for the test.
    await act(async () => void queries.invalidateQueries());
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
    expect(screen.queryByText(CANNOT_SERVE)).toBeNull();
    await at.release();
    expect(await screen.findByText('Invitation from ⁨Linh⁩')).toBeOnTheScreen();
  });

  test('of the homes, before any: why, and Try again reads them', async () => {
    const at = await linhsHome();
    at.down.add('homes');
    await look(at, <HomeScreen homeId={at.home.id} />);
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    await goOffline();
    expect(screen.getByRole('button', RETRY)).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeEnabled());
    at.down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  });

  test('over a list read before the home was in it: why, not another home', async () => {
    const at = await linhsHome();
    await at.api.createHome({ ...HOME, name: 'Nhà quê' });
    // The homes as read a minute ago, before Linh made the one the screen is about.
    const queries = untried();
    const homes = (await at.api.homes()).homes.filter((home) => home.id !== at.home.id);
    queries.setQueryData(HOMES, homes, { updatedAt: Date.now() - 60_000 });
    at.held.add('homes');
    await look(at, <HomeScreen homeId={at.home.id} />, queries);
    // While the first read is under way, the list from before tells nothing of this home.
    expect(await screen.findByLabelText('Loading your homes')).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Nhà quê' })).toBeNull();
    at.down.add('homes');
    await at.release();
    // The error page's alert: the notice above the page that the old list showed has the same
    // words, from the cache, a moment before the page hears of the failure.
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Nhà quê' })).toBeNull();
    at.down.clear();
    at.held.add('homes');
    await fireEvent.press(screen.getByRole('button', RETRY));
    // The list it shows nothing of stays while it is read again, which the button says.
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeBusy());
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    await at.release();
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  });

  test('of the homes, once a read showed the first home in place of one left: it stays', async () => {
    const at = await linhsHome();
    const an = await signedIn('An', at.cloud);
    const ans = await an.api.createHome({ ...HOME, name: 'Nhà An' });
    await at.api.acceptInvitation((await an.api.createInvitation(ans.id)).code);
    const queries = await look(at, <HomeScreen homeId={ans.id} />);
    expect(await screen.findByRole('header', { name: 'Nhà An' })).toBeOnTheScreen();
    // An removes Linh from her home, and a read tells the screen, which shows Linh's own.
    const linh = (await an.api.members(ans.id)).members.find(
      (each) => each.display_name === 'Linh',
    );
    await an.api.removeMember(ans.id, linh!.id);
    const before = at.reads('homes');
    await readAgain(queries);
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
    // That read was since the page opened: it needs no other.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(at.reads('homes')).toBe(before + 1);
    at.down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  });

  test('over no homes read before: why, not the welcome of a person with none', async () => {
    const at = await linhsHome();
    // No homes as read a minute ago, before Linh made hers.
    const queries = untried();
    queries.setQueryData(HOMES, [], { updatedAt: Date.now() - 60_000 });
    at.held.add('homes');
    await look(at, <HomeScreen />, queries);
    // While the first read is under way, the list from before tells nothing of Linh's homes.
    expect(await screen.findByLabelText('Loading your homes')).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Welcome' })).toBeNull();
    at.down.add('homes');
    await at.release();
    expect(await screen.findByRole('alert', { name: CANNOT_SERVE })).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Welcome' })).toBeNull();
    at.down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  });

  test('over a fresh list without the home: read again at once', async () => {
    const at = await linhsHome();
    await at.api.createHome({ ...HOME, name: 'Nhà quê' });
    // Read a moment ago, before Linh made the home the screen is about: fresh, which TanStack
    // Query does not read again as a screen opens.
    const queries = newQueryClient(runtimeSettings().queries);
    const homes = (await at.api.homes()).homes.filter((home) => home.id !== at.home.id);
    queries.setQueryData(HOMES, homes);
    await look(at, <HomeScreen homeId={at.home.id} />, queries);
    expect(await screen.findByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
  });

  test('of the people and the invitations, once shown: they stay, under one notice', async () => {
    const at = await linhsHome();
    const queries = await look(at, <HomeScreen homeId={at.home.id} />);
    await screen.findByRole('header', { name: INVITATIONS });
    await screen.findByText('Bà');
    at.down.add('members');
    at.down.add('invitations');
    await readAgain(queries);
    expect(screen.getAllByRole('status', { name: OUTDATED })).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Bà')).toBeOnTheScreen();
    expect(screen.getByText('Invitation from ⁨Linh⁩')).toBeOnTheScreen();
    at.down.clear();
    const before = { members: at.reads('members'), invitations: at.reads('invitations') };
    await fireEvent.press(screen.getByRole('button', REFRESH));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(at.reads('members')).toBe(before.members + 1);
    expect(at.reads('invitations')).toBe(before.invitations + 1);
  });

  test('of the people, before any: why, in their place, and Try again reads them', async () => {
    const at = await linhsHome();
    at.down.add('members');
    await look(at, <HomeScreen homeId={at.home.id} />);
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Nhà Linh' })).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    await goOffline();
    expect(screen.getByRole('button', RETRY)).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeEnabled());
    at.down.clear();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Bà')).toBeOnTheScreen();
    expect(screen.queryByText(CANNOT_SERVE)).toBeNull();
  });

  test('of the invitations, before any: why, in their place, and Try again reads them', async () => {
    const at = await linhsHome();
    at.down.add('invitations');
    await look(at, <HomeScreen homeId={at.home.id} />);
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: INVITATIONS })).toBeOnTheScreen();
    expect(screen.getByText('Bà')).toBeOnTheScreen();
    at.down.clear();
    at.held.add('invitations');
    await fireEvent.press(screen.getByRole('button', RETRY));
    // The part stays while they are read again, which its button says.
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeBusy());
    expect(screen.getByRole('header', { name: INVITATIONS })).toBeOnTheScreen();
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    await at.release();
    expect(await screen.findByText('Invitation from ⁨Linh⁩')).toBeOnTheScreen();
    expect(screen.queryByText(CANNOT_SERVE)).toBeNull();
  });

  test('of no invitations: still none shown', async () => {
    const at = await linhsHome();
    const { invitations } = await at.api.invitations(at.home.id);
    for (const invitation of invitations) await at.api.revokeInvitation(at.home.id, invitation.id);
    const queries = await look(at, <HomeScreen homeId={at.home.id} />);
    await screen.findByText('Bà');
    at.down.add('invitations');
    await readAgain(queries);
    expect(screen.getByText(OUTDATED)).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: INVITATIONS })).toBeNull();
  });

  test('of every home, once shown: they stay, and Refresh reads them again', async () => {
    const at = await linhsHome();
    const queries = await look(at, <HomesScreen />);
    await screen.findByText('Nhà Linh');
    at.down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Nhà Linh')).toBeOnTheScreen();
    at.down.clear();
    const before = at.reads('homes');
    await fireEvent.press(screen.getByRole('button', REFRESH));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
    expect(at.reads('homes')).toBe(before + 1);
  });

  test('of every home, before any: why, and Try again reads them', async () => {
    const at = await linhsHome();
    at.down.add('homes');
    await look(at, <HomesScreen />);
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    await goOffline();
    expect(screen.getByRole('button', RETRY)).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeEnabled());
    at.held.add('homes');
    await fireEvent.press(screen.getByRole('button', RETRY));
    // Why stays while they are read again, which the button says, and again once that fails.
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeBusy());
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    await at.release();
    await waitFor(() => expect(screen.getByRole('button', RETRY)).not.toBeBusy());
    expect(screen.getByText(CANNOT_SERVE)).toBeOnTheScreen();
    at.down.clear();
    await fireEvent.press(screen.getByRole('button', RETRY));
    expect(await screen.findByText('Nhà Linh')).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('of the homes, on the link made: it stays, under the notice', async () => {
    const at = await linhsHome();
    const queries = await look(at, <InviteScreen homeId={at.home.id} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Make a link' }));
    expect(await screen.findByRole('header', { name: 'The link is ready' })).toBeOnTheScreen();
    at.down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'The link is ready' })).toBeOnTheScreen();
  });

  test.each([
    ['inviting someone', (homeId: string) => <InviteScreen homeId={homeId} />],
    ['adding a profile', (homeId: string) => <AddProfileScreen homeId={homeId} />],
  ])('of the homes, on the page for %s: it stays, under the notice', async (_, page) => {
    const at = await linhsHome();
    const queries = await look(at, page(at.home.id));
    expect(await screen.findByText(/Nhà Linh/)).toBeOnTheScreen();
    at.down.add('homes');
    await readAgain(queries);
    expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
    expect(screen.getByText(/Nhà Linh/)).toBeOnTheScreen();
    at.down.clear();
    await fireEvent.press(screen.getByRole('button', REFRESH));
    await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
  });

  test('of the homes, before any, on a page of one home: why, and Try again, faint offline', async () => {
    const at = await linhsHome();
    at.down.add('homes');
    await look(at, <InviteScreen homeId={at.home.id} />);
    expect(await screen.findByText(CANNOT_SERVE)).toBeOnTheScreen();
    await goOffline();
    expect(screen.getByRole('button', RETRY)).toBeDisabled();
    await goOnline();
    await waitFor(() => expect(screen.getByRole('button', RETRY)).toBeEnabled());
    at.down.clear();
    await fireEvent.press(screen.getByRole('button', RETRY));
    expect(await screen.findByText(/Nhà Linh/)).toBeOnTheScreen();
  });
});
