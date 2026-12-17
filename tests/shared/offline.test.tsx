// SPDX-License-Identifier: MIT
// The strip that says that the phone is offline (ADR-0009): it comes once the phone has said so
// for a while without a break, says when the phone is back, says nothing while the app is in the
// background, and is what disables the buttons that need the cloud.
import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Platform, type AppStateStatus } from 'react-native';

import { runtimeSettings } from '@/src/shared/config';
import { Screen, Text } from '@/src/shared/design';
import { OfflineNotice, OfflineStrip, useOffline } from '@/src/shared/queries';

import { renderScreen } from '../render';

const OFFLINE = 'No internet connection. Changes can be made once this phone is back online.';
const BACK = 'This phone is back online.';
const settings = runtimeSettings().offline_notice;
const DELAY = settings.delay * 1000;
const BACK_ONLINE = settings.back_online * 1000;
const announce = AccessibilityInfo.announceForAccessibilityWithOptions as jest.Mock;

// Those who follow the app's state, as React Native's `AppState` tells them.
const apps = new Set<(status: AppStateStatus) => void>();

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    const follower = listener as (status: AppStateStatus) => void;
    apps.add(follower);
    return { remove: () => void apps.delete(follower) } as ReturnType<
      typeof AppState.addEventListener
    >;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// What the page's buttons that need the cloud see.
function Buttons() {
  return <Text>{useOffline() ? 'Faint' : 'Pressable'}</Text>;
}

/** A page under the app’s strip, on Jest’s clock, in the catalog of `languages`. */
async function open(languages?: string[]) {
  jest.useFakeTimers();
  await renderScreen(
    <OfflineStrip settings={settings}>
      <Screen>
        <Buttons />
      </Screen>
    </OfflineStrip>,
    languages,
  );
}

const online = (is: boolean) => act(async () => onlineManager.setOnline(is));
/**
 * The app's state changes: `background`, `inactive` (iOS, under Control Center or a call), `active`.
 * TanStack Query hears it as its focus, as `followTheApp` tells it in the app (its network check
 * would undo the tests' own): the strip is seen to follow `AppState` itself, not the focus.
 */
const app = (status: AppStateStatus) =>
  act(async () => {
    focusManager.setFocused(status === 'active');
    for (const follower of [...apps]) follower(status);
  });
const pass = (milliseconds: number) =>
  act(async () => {
    jest.advanceTimersByTime(milliseconds);
  });

/** What the strip says, and whether the buttons that need the cloud are faint. */
function seen() {
  const says = screen.queryByText(OFFLINE) ? 'offline' : screen.queryByText(BACK) ? 'back' : 'none';
  return [says, screen.getByText(/^(Faint|Pressable)$/).props.children];
}

test('the strip comes once the phone has said it is offline for the delay, without a break', async () => {
  await open();
  expect(seen()).toEqual(['none', 'Pressable']);
  await online(false);
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
  expect(screen.getByText(OFFLINE)).toBeOnTheScreen();
});

test('a phone offline as the app starts waits the delay too', async () => {
  onlineManager.setOnline(false);
  await open();
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
});

test('back online within the delay, nothing shows, and offline again waits the whole delay', async () => {
  await open();
  await online(false);
  await pass(DELAY - 1);
  await online(true);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(DELAY + BACK_ONLINE);
  expect(seen()).toEqual(['none', 'Pressable']);
  await online(false);
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
});

test('back online, the strip says so for its while, the buttons pressable again, then leaves', async () => {
  await open();
  await online(false);
  await pass(DELAY);
  await online(true);
  expect(seen()).toEqual(['back', 'Pressable']);
  expect(screen.getByText(BACK)).toBeOnTheScreen();
  await pass(BACK_ONLINE - 1);
  expect(seen()).toEqual(['back', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['none', 'Pressable']);
});

test('offline again while it says back online: the strip leaves, and the delay starts again', async () => {
  await open();
  await online(false);
  await pass(DELAY);
  await online(true);
  await pass(BACK_ONLINE - 1);
  await online(false);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
});

test('in the background nothing shows; back in front, that the phone is back if the strip had said it was offline', async () => {
  await open();
  await online(false);
  await pass(DELAY);
  await app('background');
  expect(seen()).toEqual(['none', 'Pressable']);
  // Back online meanwhile: the strip had said offline, so it says back online, for its while.
  await online(true);
  expect(seen()).toEqual(['none', 'Pressable']);
  await app('active');
  expect(seen()).toEqual(['back', 'Pressable']);
  await pass(BACK_ONLINE);
  expect(seen()).toEqual(['none', 'Pressable']);
});

test('back in front, no "back online" for what the strip did not say offline, nor again', async () => {
  await open();
  // Offline and back in the background, the strip having said nothing.
  await app('background');
  await online(false);
  await pass(DELAY);
  await online(true);
  await app('active');
  expect(seen()).toEqual(['none', 'Pressable']);
  // Away while it says back online: it has said so.
  await online(false);
  await pass(DELAY);
  await online(true);
  expect(seen()).toEqual(['back', 'Pressable']);
  await app('background');
  await app('active');
  expect(seen()).toEqual(['none', 'Pressable']);
});

test('Android 15 blocks the network of an app in the background: back in front with the network working, nothing shows', async () => {
  await open();
  // Away for longer than the delay, the network blocked, which expo-network says as no network.
  await app('background');
  await online(false);
  await pass(10 * DELAY);
  // Back in front, still blocked for a moment, then given back within the delay.
  await app('active');
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(DELAY - 1);
  await online(true);
  await pass(DELAY);
  expect(seen()).toEqual(['none', 'Pressable']);
  // Given back before the app hears that it is in front: nothing either.
  await app('background');
  await online(false);
  await pass(10 * DELAY);
  await online(true);
  await app('active');
  await pass(DELAY);
  expect(seen()).toEqual(['none', 'Pressable']);
  // Lost in front: the strip after the delay, as ever.
  await online(false);
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
});

test('the strip had said offline: back in front, back online once the network is given back within the delay', async () => {
  await open();
  await online(false);
  await pass(DELAY);
  await app('background');
  await pass(10 * DELAY);
  await app('active');
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(DELAY - 1);
  await online(true);
  expect(seen()).toEqual(['back', 'Pressable']);
  await pass(BACK_ONLINE);
  expect(seen()).toEqual(['none', 'Pressable']);
});

test('offline back in front: the strip after the whole delay, counted from the return', async () => {
  await open();
  await app('background');
  await online(false);
  await pass(10 * DELAY);
  await app('active');
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
  // Still offline after the strip had said so: the same.
  await app('background');
  await pass(DELAY);
  await app('active');
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
});

test('offline in front, then away within the delay: back in front, the delay starts again', async () => {
  await open();
  await online(false);
  await pass(DELAY - 1);
  await app('background');
  await app('active');
  await pass(DELAY - 1);
  expect(seen()).toEqual(['none', 'Pressable']);
  await pass(1);
  expect(seen()).toEqual(['offline', 'Faint']);
});

test('iOS’s Control Center or Notification Center over the app is not the background: the strip stays, and each change is heard once', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await open();
  await online(false);
  await pass(DELAY);
  // Notification Center, looked at and gone.
  await app('inactive');
  expect(seen()).toEqual(['offline', 'Faint']);
  await app('active');
  // Control Center, where Wi-Fi is turned on.
  await app('inactive');
  await online(true);
  expect(seen()).toEqual(['back', 'Pressable']);
  await app('active');
  expect(seen()).toEqual(['back', 'Pressable']);
  expect(announce.mock.calls.map(([text]) => text)).toEqual([OFFLINE, BACK]);
});

test('the strip speaks the catalog’s language', async () => {
  await open(['vi']);
  await online(false);
  await pass(DELAY);
  expect(
    screen.getByText(
      'Điện thoại đang mất kết nối Internet. Bạn có thể thay đổi khi có mạng trở lại.',
    ),
  ).toBeOnTheScreen();
  await online(true);
  expect(screen.getByText('Điện thoại đã có mạng trở lại.')).toBeOnTheScreen();
});

test('once stopped, the state neither follows the phone nor wakes', () => {
  jest.useFakeTimers();
  const notice = new OfflineNotice(settings);
  const heard = jest.fn();
  notice.subscribe(heard);
  const stop = notice.start();
  onlineManager.setOnline(false);
  stop();
  jest.advanceTimersByTime(DELAY);
  onlineManager.setOnline(true);
  onlineManager.setOnline(false);
  expect(apps.size).toBe(0);
  jest.advanceTimersByTime(DELAY);
  expect(heard).not.toHaveBeenCalled();
  expect(notice.current()).toBe('none');
});

test('started while the app is in the background, the strip waits for the front, then the delay', () => {
  jest.useFakeTimers();
  const before = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  const notice = new OfflineNotice(settings);
  const stop = notice.start();
  try {
    onlineManager.setOnline(false);
    jest.advanceTimersByTime(DELAY);
    expect(notice.current()).toBe('none');
    for (const follower of apps) follower('active');
    jest.advanceTimersByTime(DELAY - 1);
    expect(notice.current()).toBe('none');
    jest.advanceTimersByTime(1);
    expect(notice.current()).toBe('offline');
  } finally {
    stop();
    if (before) Object.defineProperty(AppState, 'currentState', before);
  }
});

test('a listener hears each change once, and no timer is left waiting for nothing', () => {
  jest.useFakeTimers();
  const notice = new OfflineNotice(settings);
  const heard = jest.fn(() => notice.current());
  notice.subscribe(heard);
  const stop = notice.start();
  onlineManager.setOnline(false);
  expect(jest.getTimerCount()).toBe(1);
  onlineManager.setOnline(true);
  expect(jest.getTimerCount()).toBe(0);
  onlineManager.setOnline(false);
  jest.advanceTimersByTime(DELAY);
  for (const follower of apps) follower('active');
  onlineManager.setOnline(true);
  jest.advanceTimersByTime(BACK_ONLINE);
  expect(jest.getTimerCount()).toBe(0);
  expect(heard.mock.results.map((result) => result.value)).toEqual(['offline', 'back', 'none']);
  stop();
});

test('a listener that stopped listening is not called', () => {
  jest.useFakeTimers();
  const notice = new OfflineNotice(settings);
  const heard = jest.fn();
  const stopListening = notice.subscribe(heard);
  const stop = notice.start();
  stopListening();
  onlineManager.setOnline(false);
  jest.advanceTimersByTime(DELAY);
  expect(notice.current()).toBe('offline');
  expect(heard).not.toHaveBeenCalled();
  stop();
});
