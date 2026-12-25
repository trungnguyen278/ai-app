// SPDX-License-Identifier: MIT
// What a person is told of a request that the cloud relays to a device, refused past a rate: how
// long to wait, and in which words (the app API 1.22, How often a device is asked).
import {
  asksToWait,
  failureMessage,
  Refused,
  relayWait,
  Unavailable,
  waitMessage,
} from '@/src/shared/cloud';

const NOW = Date.UTC(2026, 11, 25, 18, 0, 0);

test('a 429 with Retry-After asks to wait that long from when it came', () => {
  const refused = new Refused('openSetup', 429, 'about:blank', 6);
  expect(relayWait(refused, NOW)).toEqual({ seconds: 6, until: NOW + 6000 });
  expect(asksToWait(refused)).toBe(true);
});

test.each([
  [
    'a 429 without Retry-After, which the cloud says only as too many tries',
    new Refused('openSetup', 429, 'about:blank'),
  ],
  ['a 429 that asks for no time', new Refused('openSetup', 429, 'about:blank', 0)],
  ['another refusal with Retry-After', new Refused('openSetup', 409, 'about:blank', 6)],
  ['a cloud that cannot serve, with Retry-After', new Unavailable('openSetup', 503, 6)],
  ['what is no refusal', new Error('openSetup')],
])('%s asks for no wait', (_, error) => {
  expect(relayWait(error, NOW)).toBeUndefined();
  expect(asksToWait(error)).toBe(false);
});

test('a 429 that asks for no wait is still said as too many tries', () => {
  expect(failureMessage(new Refused('openSetup', 429, 'about:blank'))).toBe('cloud.busy');
});

test.each([
  [1, 'cloud.wait.seconds', 1],
  [59, 'cloud.wait.seconds', 59],
  [60, 'cloud.wait.minutes', 1],
  [61, 'cloud.wait.minutes', 2],
  [3599, 'cloud.wait.minutes', 60],
  [3600, 'cloud.wait.hours', 1],
  [3601, 'cloud.wait.hours', 2],
])('a wait of %i seconds is said as %s, %i, rounded up', (seconds, id, count) => {
  expect(waitMessage(seconds)).toEqual({ id, count });
});
