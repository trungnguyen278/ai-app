// SPDX-License-Identifier: MIT
// What a request refused past a rate says while its wait runs: the wait that it is given, from
// what is left of it as it shows (the app API 1.22, How often a device is asked).
import { screen } from '@testing-library/react-native';

import { WaitNotice } from '@/src/devices';

import { renderScreen } from '../render';

test('says another wait given in place of the first, from what is left of it then', async () => {
  const now = Date.now();
  const view = await renderScreen(<WaitNotice wait={{ seconds: 6, until: now + 6_000 }} />);
  expect(screen.getByRole('alert', { name: /\b6\W+seconds\.$/ })).toBeOnTheScreen();
  await view.rerender(<WaitNotice wait={{ seconds: 120, until: now + 120_000 }} />);
  expect(screen.getByRole('alert', { name: /\b2\W+minutes\.$/ })).toBeOnTheScreen();
});
