// SPDX-License-Identifier: MIT
// The cache of what the cloud answers: only silence, or a cloud that cannot serve, is tried
// again, as often as the configuration says; changes never are.
import { MutationObserver, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';

import { loadSettings } from '@/app.config';
import { Refused, SignedOut, Unavailable, Unreachable } from '@/src/shared/cloud';
import { newQueryClient, retries, useReadSinceOpened } from '@/src/shared/queries';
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

test('a change is sent as it is asked, offline too, never held for later', async () => {
  onlineManager.setOnline(false);
  const sent = jest.fn(async () => 'sent');
  const change = new MutationObserver(newQueryClient(queries), { mutationFn: sent });
  await expect(change.mutate()).resolves.toBe('sent');
  expect(sent).toHaveBeenCalledTimes(1);
  expect(change.getCurrentResult().isPaused).toBe(false);
});

test('a read since a page opened, over no read under way: any later success, a clock set back included', async () => {
  const client = newQueryClient(queries);
  const refetch = jest.fn(() => Promise.resolve());
  const { result, rerender } = await renderHook(
    ({ at, subject }: { at: number; subject: string }) =>
      useReadSinceOpened({ dataUpdatedAt: at, refetch }, subject, false, ['list']),
    {
      initialProps: { at: 100, subject: 'a' },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    },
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
  // A list that holds its subject needs no read of its own.
  expect(refetch).not.toHaveBeenCalled();
});

test('a mark taken for an earlier opening is not taken for a later one, of the same subject too', async () => {
  const client = newQueryClient(queries);
  // A read under way as each opening renders, which the page drops, slow to settle.
  void client.prefetchQuery({ queryKey: ['list'], queryFn: () => new Promise<never>(() => {}) });
  const dropping: (() => void)[] = [];
  jest
    .spyOn(client, 'cancelQueries')
    .mockImplementation(() => new Promise<void>((settle) => dropping.push(settle)));
  const refetch = jest.fn(() => Promise.resolve());
  const { result, rerender } = await renderHook(
    ({ subject }: { subject: string }) =>
      useReadSinceOpened({ dataUpdatedAt: 100, refetch }, subject, false, ['list']),
    {
      initialProps: { subject: 'a' },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    },
  );
  await rerender({ subject: 'b' });
  await rerender({ subject: 'a' });
  expect(dropping).toHaveLength(3);
  // The first opening's drop settles: the list's last read then is no mark of the opening now.
  await act(async () => dropping[0]?.());
  expect(result.current).toBe(false);
  client.clear();
});
