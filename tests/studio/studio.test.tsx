// SPDX-License-Identifier: MIT
import { fireEvent, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';

import { TARGET } from '@/src/shared/design';
import {
  ColorsScreen,
  ComponentsScreen,
  LayoutScreen,
  MotionScreen,
  ROBOT_TONES,
  StudioScreen,
  TypeScreen,
} from '@/src/studio';

import { design, renderScreen } from '../render';

// The tones' names in English, as the catalog gives them.
const TONE_NAMES: Record<string, string> = {
  cyan: 'Cyan',
  warm: 'Warm',
  rose: 'Rose',
  red: 'Red',
  blue: 'Blue',
  green: 'Green',
  purple: 'Purple',
  orange: 'Orange',
  white: 'White',
};

test('the studio chooses the appearance', async () => {
  await renderScreen(<StudioScreen />);
  const [system] = screen.getAllByRole('radio', { name: 'System' });
  expect(system).toBeChecked();
  await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
  expect(design().theme.scheme).toBe('dark');
  expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  expect(screen.getAllByRole('radio', { name: 'System' })[0]).not.toBeChecked();
});

test('the studio chooses the motion, whatever the phone asks', async () => {
  await renderScreen(<StudioScreen />);
  expect(design().motion).toBe('system');
  await fireEvent.press(screen.getByRole('radio', { name: 'Reduced' }));
  expect(design().reducedMotion).toBe(true);
  await fireEvent.press(screen.getByRole('radio', { name: 'Full' }));
  expect(design().reducedMotion).toBe(false);
  expect(screen.getByRole('radio', { name: 'Full' })).toBeChecked();
});

test('a choice ticks when it moves, and not when it stays', async () => {
  const tick = jest.spyOn(Haptics, 'selectionAsync');
  await renderScreen(<StudioScreen />);
  await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
  expect(tick).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
  expect(tick).toHaveBeenCalledTimes(1);
  tick.mockRestore();
});

test("the studio tries each of the robot's tones, named for screen readers", async () => {
  await renderScreen(<StudioScreen />);
  for (const [name, tone] of Object.entries(ROBOT_TONES)) {
    const label = TONE_NAMES[name];
    await fireEvent.press(screen.getByRole('radio', { name: label }));
    expect(design().tone).toBe(tone);
    expect(screen.getByRole('radio', { name: label })).toBeChecked();
  }
});

test('each page opens from a row, laid out as one', async () => {
  await renderScreen(<StudioScreen />);
  const rows = screen.getAllByRole('link');
  expect(rows).toHaveLength(7);
  for (const row of rows) {
    expect(row).toHaveStyle({ flexDirection: 'row', minHeight: TARGET });
  }
});

test('the studio leads to each page, in the phone’s language', async () => {
  await renderScreen(<StudioScreen />, ['vi']);
  for (const page of [
    'Màu sắc',
    'Chữ',
    'Khoảng cách và góc bo',
    'Thành phần',
    'Chuyển động',
    'Thiết bị đang chờ cài đặt',
    'Điện thoại khác',
  ]) {
    expect(screen.getByRole('link', { name: page })).toBeOnTheScreen();
  }
});

test("the colours page shows every one of the robot's tones", async () => {
  await renderScreen(<ColorsScreen />);
  for (const name of Object.keys(ROBOT_TONES)) {
    expect(screen.getByText(TONE_NAMES[name])).toBeOnTheScreen();
  }
  expect(screen.getAllByText('Accent')).toHaveLength(2);
});

test('the colours page gives each contrast in the phone’s language', async () => {
  await renderScreen(<ColorsScreen />, ['vi']);
  // Vietnamese writes a decimal comma.
  expect(screen.getAllByText(/ít nhất \d+,\d+:1$/).length).toBeGreaterThan(0);
});

test.each([
  ['type', TypeScreen, 'Hello! Your robot is waiting for you at home.'],
  ['layout', LayoutScreen, 'Corners'],
])('the %s page shows', async (_, Page, text) => {
  await renderScreen(<Page />);
  expect(screen.getAllByText(text).length).toBeGreaterThan(0);
});

test('the components page shows a button of every weight and state', async () => {
  await renderScreen(<ComponentsScreen />);
  // Primary, secondary, plain, danger, disabled, busy, the one that toggles busy, the four that
  // bring notices, the three of the strip, and the one that moves the progress bar.
  expect(screen.getAllByRole('button')).toHaveLength(15);
  expect(screen.getByRole('button', { name: 'Remove from the home' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Not available' })).toBeDisabled();
  // Only the sample progress bar, until a button is busy.
  expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Start or stop it' }));
  expect(screen.getByRole('button', { name: 'Connecting' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Connecting' })).toBeBusy();
});

test('the components page shows a switch, busy with the buttons, and a progress bar that moves', async () => {
  await renderScreen(<ComponentsScreen />);
  const quiet = () => screen.getByRole('switch', { name: 'Quiet at night' });
  expect(quiet()).toBeChecked();
  await fireEvent.press(quiet());
  expect(quiet()).not.toBeChecked();
  expect(screen.getByRole('switch', { name: 'Not available' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Start or stop it' }));
  expect(quiet()).toBeBusy();
  const bar = () => screen.getByRole('progressbar', { name: 'Downloading an update' });
  expect(bar()).toHaveAccessibilityValue({ now: 25 });
  for (const now of [50, 75, 100, 0]) {
    await fireEvent.press(screen.getByRole('button', { name: 'Advance' }));
    expect(bar()).toHaveAccessibilityValue({ now });
  }
});

test('the components page shows a choice to make, busy with the buttons, and one not available', async () => {
  await renderScreen(<ComponentsScreen />);
  const never = () => screen.getAllByRole('radio', { name: 'Never' });
  expect(never()).toHaveLength(2);
  expect(screen.getAllByRole('radio', { name: 'When spoken to' })[0]).toBeChecked();
  expect(never()[0].props.accessibilityHint).toBe('It shows on its screen what it would say.');
  await fireEvent.press(never()[0]);
  expect(never()[0]).toBeChecked();
  expect(never()[1]).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Start or stop it' }));
  expect(never()[0]).toBeBusy();
});

test('the components page brings notices for a screen reader to say', async () => {
  await renderScreen(<ComponentsScreen />);
  const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
  // The page's field shows its fault, an alert too: the notices are found by their text.
  const FIRST = 'The robot did not answer.';
  const SECOND = 'The robot still did not answer.';
  const NEWS = 'The robot has a new reminder.';
  const alert = (name: string) => screen.queryByRole('alert', { name });
  const status = () => screen.queryByRole('status', { name: NEWS });
  expect(alert(FIRST)).toBeNull();
  await press('Fail');
  expect(alert(FIRST)).toBeOnTheScreen();
  await press('Fail');
  expect(alert(SECOND)).toBeOnTheScreen();
  expect(alert(FIRST)).toBeNull();
  await press('Clear');
  expect(alert(SECOND)).toBeNull();
  await press('Tell');
  expect(status()).toBeOnTheScreen();
  expect(alert(FIRST)).toBeNull();
  await press('Clear');
  expect(status()).toBeNull();
  await press('Both at once');
  expect(alert(FIRST)).toBeOnTheScreen();
  expect(status()).toBeOnTheScreen();
});

test('the components page shows the strip, offline, back online, and hidden', async () => {
  await renderScreen(<ComponentsScreen />);
  const OFFLINE = 'No internet connection. Changes can be made once this phone is back online.';
  const BACK = 'This phone is back online.';
  const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
  expect(screen.queryByText(OFFLINE)).toBeNull();
  await press('Offline');
  expect(screen.getByText(OFFLINE)).toBeOnTheScreen();
  await press('Back online');
  expect(screen.getByText(BACK)).toBeOnTheScreen();
  expect(screen.queryByText(OFFLINE)).toBeNull();
  await press('Hide');
  expect(screen.queryByText(BACK)).toBeNull();
});

test('the motion page adds and removes items', async () => {
  await renderScreen(<MotionScreen />);
  expect(screen.getByText('Item 3')).toBeOnTheScreen();
  expect(screen.queryByText('Item 4')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Add one' }));
  expect(screen.getByText('Item 4')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Remove one' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Remove one' }));
  expect(screen.queryByText('Item 3')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Replay' }));
  expect(screen.getByText('Item 2')).toBeOnTheScreen();
});
