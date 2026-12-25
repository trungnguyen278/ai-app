// SPDX-License-Identifier: MIT
// The session's waits: a request that the cloud refused past a rate, held for its device until
// the time that the cloud gave, and what a page shows of it when it opens (the app API, Rate
// limits).
import { type RelayWait, secondsLeft, Waits } from '@/src/shared/cloud';

const WAIT: RelayWait = { seconds: 30, until: 1_000_000 };

test('holds a wait per device and request, the later one in place of the earlier', () => {
  const waits = new Waits();
  waits.hold('robot', 'updates', WAIT);
  expect(waits.on('robot', 'updates')).toBe(WAIT);
  expect(waits.on('robot', 'openSetup')).toBeUndefined();
  expect(waits.on('lamp', 'updates')).toBeUndefined();
  const later = { seconds: 60, until: 2_000_000 };
  waits.hold('robot', 'updates', later);
  expect(waits.on('robot', 'updates')).toBe(later);
});

test('tells each watcher of every change, until it stops watching, and a clear of none tells nobody', () => {
  const waits = new Waits();
  const told = jest.fn();
  const stop = waits.subscribe(told);
  waits.clear();
  expect(told).not.toHaveBeenCalled();
  waits.hold('robot', 'dropInOn', WAIT);
  expect(told).toHaveBeenCalledTimes(1);
  waits.clear();
  expect(told).toHaveBeenCalledTimes(2);
  expect(waits.on('robot', 'dropInOn')).toBeUndefined();
  stop();
  waits.hold('robot', 'dropInOn', WAIT);
  expect(told).toHaveBeenCalledTimes(2);
});

test('the seconds left of a wait: rounded up, at least one, and at most what the cloud said', () => {
  expect(secondsLeft(WAIT, WAIT.until - 30_000)).toBe(30);
  expect(secondsLeft(WAIT, WAIT.until - 4_001)).toBe(5);
  expect(secondsLeft(WAIT, WAIT.until - 4_000)).toBe(4);
  expect(secondsLeft(WAIT, WAIT.until - 1)).toBe(1);
  expect(secondsLeft(WAIT, WAIT.until)).toBe(1);
  // A clock set back since does not make it longer than the cloud's.
  expect(secondsLeft(WAIT, WAIT.until - 90_000)).toBe(30);
});
