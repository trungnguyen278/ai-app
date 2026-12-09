// SPDX-License-Identifier: MIT
// The cache of what the cloud answers: only silence, or a cloud that cannot serve, is tried
// again, as often as the configuration says; changes never are.
import { renderHook } from '@testing-library/react-native';

import { loadSettings } from '@/app.config';
import { Refused, SignedOut, Unavailable, Unreachable } from '@/src/shared/cloud';
import { newQueryClient, retries, useReadSince } from '@/src/shared/queries';
import { ProtocolError } from '@/src/shared/protocols';

const { queries } = loadSettings('development');

test.each([
  ['no answer', new Unreachable('offline'), true],
  ['a cloud that cannot serve', new Unavailable('account', 503), true],
  ['a refusal', new Refused('account', 404, 'about:blank'), false],
  ['an ended session', new SignedOut('account'), false],
  ['a broken answer', new ProtocolError('account', '/', 'is not JSON'), false],
])('after %s, a read is tried again: %s', (_, error, again) => {
  expect(retries(queries)(0, error)).toBe(again);
});

test('a read is tried again as many times as the configuration says, and no more', () => {
  const tries = Array.from({ length: queries.retries + 1 }, (_, failures) =>
    retries(queries)(failures, new Unreachable('timeout')),
  );
  expect(tries).toEqual([...Array(queries.retries).fill(true), false]);
});

test('reads stay fresh for the configured time, and changes are never sent again', () => {
  const defaults = newQueryClient(queries).getDefaultOptions();
  expect(defaults.queries?.staleTime).toBe(queries.stale_time * 1000);
  expect(defaults.mutations?.retry).toBe(false);
});

test('a read since a moment: any later success, a clock set back included', async () => {
  const { result, rerender } = await renderHook(
    ({ at, subject }: { at: number; subject: string }) =>
      useReadSince({ dataUpdatedAt: at }, subject),
    { initialProps: { at: 100, subject: 'a' } },
  );
  expect(result.current).toBe(false);
  // A read that fails leaves the time of the last success.
  await rerender({ at: 100, subject: 'a' });
  expect(result.current).toBe(false);
  await rerender({ at: 200, subject: 'a' });
  expect(result.current).toBe(true);
  // Another subject starts again, from what the cache holds now.
  await rerender({ at: 300, subject: 'b' });
  expect(result.current).toBe(false);
  // The phone's clock set back: a later read, though its time is earlier.
  await rerender({ at: 250, subject: 'b' });
  expect(result.current).toBe(true);
});

test('a read since a deadline passed: none before it counts, nor the list it found', async () => {
  const { result, rerender } = await renderHook(
    ({ at, passed }: { at: number; passed: boolean }) =>
      useReadSince({ dataUpdatedAt: at }, passed),
    { initialProps: { at: 100, passed: false } },
  );
  await rerender({ at: 200, passed: false });
  await rerender({ at: 200, passed: true });
  expect(result.current).toBe(false);
  await rerender({ at: 300, passed: true });
  expect(result.current).toBe(true);
});
