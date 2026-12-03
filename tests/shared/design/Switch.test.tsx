// SPDX-License-Identifier: MIT
// A setting that is on or off: one switch to screen readers, named by its label with its line
// after it; a tick and the other value when it is pressed; what busy and disabled leave of it;
// and each platform's own switch, in the theme's colours.
import { fireEvent, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { DISABLED_OPACITY, Switch } from '@/src/shared/design';

import { design, renderScreen } from '../../render';

const LABEL = 'Automatic updates';
const DETAIL = 'It installs each update when it is idle.';

function Automatic(props: {
  value?: boolean;
  onChange?: (value: boolean) => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  return (
    <Switch
      testID="automatic"
      label={LABEL}
      detail={DETAIL}
      value={props.value ?? true}
      onChange={props.onChange ?? (() => {})}
      disabled={props.disabled}
      busy={props.busy}
    />
  );
}

const row = () => screen.getByRole('switch', { name: LABEL });
const native = () => screen.getByTestId('switch-native', { includeHiddenElements: true });

afterEach(() => jest.restoreAllMocks());

test('the row is one switch, named by its label, with its line read after it', async () => {
  await renderScreen(<Automatic />);
  // The platform's switch only shows: screen readers hear the row.
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  expect(row()).toBeChecked();
  expect(row().props.accessibilityHint).toBe(DETAIL);
  expect(screen.getByText(DETAIL)).toBeOnTheScreen();
  expect(native().props.value).toBe(true);
});

test('off, it says so, and shows no line when it has none', async () => {
  await renderScreen(<Switch label={LABEL} value={false} onChange={() => {}} />);
  expect(row()).not.toBeChecked();
  expect(native().props.value).toBe(false);
  expect(screen.queryByText(DETAIL)).toBeNull();
});

test('pressing it ticks, and asks for the other value', async () => {
  const tick = jest.spyOn(Haptics, 'selectionAsync');
  const onChange = jest.fn();
  await renderScreen(<Automatic onChange={onChange} />);
  await fireEvent.press(row());
  expect(onChange).toHaveBeenCalledWith(false);
  expect(tick).toHaveBeenCalledTimes(1);
});

test('disabled, it is faint, and cannot be pressed', async () => {
  const onChange = jest.fn();
  await renderScreen(<Automatic onChange={onChange} disabled />);
  expect(screen.getByTestId('automatic')).toHaveStyle({ opacity: DISABLED_OPACITY });
  expect(row()).toBeDisabled();
  expect(row()).not.toBeBusy();
  expect(native().props.disabled).toBe(true);
  await fireEvent.press(row());
  expect(onChange).not.toHaveBeenCalled();
});

test('busy, the tone pulses for the eyes, it is busy, and cannot be pressed again', async () => {
  const onChange = jest.fn();
  await renderScreen(<Automatic onChange={onChange} busy />);
  // Screen readers hear it from the row, not from the dots.
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByRole('progressbar', { includeHiddenElements: true })).toBeTruthy();
  expect(row()).toBeBusy();
  expect(row()).toBeDisabled();
  // Busy is not unavailable: the setting stays as clear as ever.
  expect(screen.getByTestId('automatic')).not.toHaveStyle({ opacity: DISABLED_OPACITY });
  await fireEvent.press(row());
  expect(onChange).not.toHaveBeenCalled();
});

test('at rest, nothing pulses', async () => {
  await renderScreen(<Automatic />);
  expect(screen.queryByRole('progressbar', { includeHiddenElements: true })).toBeNull();
  expect(row()).toBeEnabled();
});

describe('on Android, Material’s switch', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'));

  test.each([
    [true, 'onAccent'],
    [false, 'outline'],
  ] as const)(
    'on %s, its thumb is in %s, over a track in the tone or the fill',
    async (on, ink) => {
      await renderScreen(<Automatic value={on} />);
      const { color } = design().theme;
      expect(native().props.thumbTintColor).toBe(color[ink]);
      expect(native().props.trackColorForTrue).toBe(color.accent);
      expect(native().props.trackColorForFalse).toBe(color.fill);
    },
  );
});

describe('on iOS, Apple’s switch', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'ios'));

  test('its track is in the tone when on, its thumb Apple’s own', async () => {
    await renderScreen(<Automatic />);
    const { color } = design().theme;
    expect(native().props.onTintColor).toBe(color.accent);
    expect(native().props.tintColor).toBe(color.fill);
    expect(native().props.thumbTintColor).toBeUndefined();
  });
});
