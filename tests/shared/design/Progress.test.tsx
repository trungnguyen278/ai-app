// SPDX-License-Identifier: MIT
// How far something is: a progress bar to screen readers, named by what is under way, with its
// percent; a bar in the tone over a track of its tint, as wide as the percent, in whole percent
// from 0 to 100.
import { screen } from '@testing-library/react-native';

import { PROGRESS, Progress } from '@/src/shared/design';

import { design, renderScreen } from '../../render';

const LABEL = 'Downloading an update';

const bar = () => screen.getByTestId('progress-bar', { includeHiddenElements: true });

test('a progress bar, named by what is under way, with its percent', async () => {
  await renderScreen(<Progress percent={42} label={LABEL} />);
  const { color } = design().theme;
  const track = screen.getByRole('progressbar', { name: LABEL });
  expect(track).toHaveAccessibilityValue({ min: 0, max: 100, now: 42 });
  expect(track).toHaveStyle({ height: PROGRESS, backgroundColor: color.accentSoft });
  expect(bar()).toHaveStyle({ width: '42%', height: PROGRESS, backgroundColor: color.accent });
});

test.each([
  [42.4, 42],
  [-5, 0],
  [130, 100],
])('%s percent shows as %s', async (percent, shown) => {
  await renderScreen(<Progress percent={percent} label={LABEL} />);
  expect(screen.getByRole('progressbar', { name: LABEL })).toHaveAccessibilityValue({
    now: shown,
  });
  expect(bar()).toHaveStyle({ width: `${shown}%` });
});
