// SPDX-License-Identifier: MIT
// What a screen says when a read in the background fails: once for all its reads, only for a
// read it shows, and only once that read had something to show; never while the strip shows.
import { QueryClientProvider, useQuery, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { runtimeSettings } from '@/src/shared/config';
import { Screen } from '@/src/shared/design';
import { OfflineStrip, Outdated } from '@/src/shared/queries';

import { goOffline, goOnline, renderScreen } from '../render';
import { heard, OUTDATED, readAgain, untried } from './cloud/failing';

const FAILED = 'That did not work. Try again.';
const REFRESH = { name: 'Refresh' };
const STRIP = 'No internet connection. Changes can be made once this phone is back online.';
const BACK = 'This phone is back online.';
const BACK_ONLINE = runtimeSettings().offline_notice.back_online * 1000;

/** A source of reads, which fail while `down` holds their key, and counts each read. */
class Source {
  readonly down = new Set<string>();
  readonly reads = new Map<string, number>();

  read(key: string): Promise<number> {
    const count = (this.reads.get(key) ?? 0) + 1;
    this.reads.set(key, count);
    return this.down.has(key) ? Promise.reject(new Error('down')) : Promise.resolve(count);
  }
}

/** A part of a screen that shows the read of `name`. */
function Shows({ name, source }: { name: string; source: Source }) {
  useQuery({ queryKey: [name], queryFn: () => source.read(name) });
  return null;
}

/**
 * A screen that shows the reads of `shown`, and says when those of `reads` failed, under the
 * app's strip, on a page.
 */
async function show(queries: QueryClient, source: Source, shown: string[], reads: string[]) {
  await renderScreen(
    <QueryClientProvider client={queries}>
      <OfflineStrip settings={runtimeSettings().offline_notice}>
        <Screen>
          {shown.map((name) => (
            <Shows key={name} name={name} source={source} />
          ))}
          <Outdated reads={reads.map((name) => ({ queryKey: [name] }))} />
        </Screen>
      </OfflineStrip>
    </QueryClientProvider>,
  );
  await waitFor(() => {
    for (const name of shown) expect(queries.getQueryData([name])).toBeDefined();
  });
}

test('a read that fails once it has shown something: why, until a read succeeds', async () => {
  const queries = untried();
  const source = new Source();
  await show(queries, source, ['homes'], ['homes']);
  expect(screen.queryByText(OUTDATED)).toBeNull();
  source.down.add('homes');
  await readAgain(queries);
  expect(screen.getByRole('status', { name: OUTDATED })).toBeOnTheScreen();
  expect(screen.getByText(FAILED)).toBeOnTheScreen();
  source.down.delete('homes');
  await readAgain(queries);
  expect(screen.queryByText(OUTDATED)).toBeNull();
  expect(screen.queryByText(FAILED)).toBeNull();
});

test('while the strip shows, offline or back online, it says it all; once it has gone, the notice is back', async () => {
  const queries = untried();
  const source = new Source();
  await show(queries, source, ['homes'], ['homes']);
  source.down.add('homes');
  await readAgain(queries);
  expect(screen.getByText(OUTDATED)).toBeOnTheScreen();
  await goOffline();
  expect(screen.getByText(STRIP)).toBeOnTheScreen();
  expect(screen.queryByText(OUTDATED)).toBeNull();
  expect(screen.queryByRole('button', REFRESH)).toBeNull();
  jest.useFakeTimers();
  try {
    // Back online, the read that the phone's return sends fails too, and the page hears of it.
    const reads = source.reads.get('homes');
    await goOnline();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(source.reads.get('homes')).toBe((reads ?? 0) + 1);
    expect(queries.getQueryState(['homes'])?.fetchStatus).toBe('idle');
    expect(screen.getByText(BACK)).toBeOnTheScreen();
    expect(screen.queryByText(OUTDATED)).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(BACK_ONLINE);
    });
    expect(screen.queryByText(BACK)).toBeNull();
    expect(screen.getByText(OUTDATED)).toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

test('a first read that fails is the screen’s to say, with nothing to show', async () => {
  const queries = untried();
  const source = new Source();
  source.down.add('homes');
  await renderScreen(
    <QueryClientProvider client={queries}>
      <Shows name="homes" source={source} />
      <Outdated reads={[{ queryKey: ['homes'] }]} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(queries.getQueryState(['homes'])?.status).toBe('error'));
  await heard();
  expect(screen.queryByText(OUTDATED)).toBeNull();
});

test('reads failing together: one notice, and Refresh reads every read of the screen', async () => {
  const queries = untried();
  const source = new Source();
  await show(queries, source, ['homes', 'members'], ['homes', 'members']);
  source.down.add('homes');
  source.down.add('members');
  await readAgain(queries);
  expect(screen.getAllByText(OUTDATED)).toHaveLength(1);
  // A read still failing keeps the notice; one under way makes Refresh busy.
  source.down.delete('homes');
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const read = source.read.bind(source);
  source.read = async (key) => {
    await held;
    return read(key);
  };
  await fireEvent.press(screen.getByRole('button', REFRESH));
  await waitFor(() => expect(screen.getByRole('button', REFRESH)).toBeBusy());
  await act(async () => release());
  await waitFor(() => expect(screen.getByRole('button', REFRESH)).not.toBeBusy());
  expect(source.reads.get('homes')).toBe(3);
  expect(source.reads.get('members')).toBe(3);
  expect(screen.getByText(OUTDATED)).toBeOnTheScreen();
  source.down.delete('members');
  await fireEvent.press(screen.getByRole('button', REFRESH));
  await waitFor(() => expect(screen.queryByText(OUTDATED)).toBeNull());
});

test('a read the screen does not name, or no longer shows, is not its to say', async () => {
  const queries = untried();
  const source = new Source();
  // Read once by a screen gone, then failed: in the cache still, with nothing to read it again.
  await queries.fetchQuery({ queryKey: ['gone'], queryFn: () => source.read('gone') });
  source.down.add('gone');
  await queries
    .fetchQuery({ queryKey: ['gone'], queryFn: () => source.read('gone') })
    .catch(() => {});
  expect(queries.getQueryState(['gone'])?.status).toBe('error');
  await show(queries, source, ['homes', 'devices'], ['homes', 'gone']);
  expect(screen.queryByText(OUTDATED)).toBeNull();
  source.down.add('devices');
  await readAgain(queries);
  expect(queries.getQueryState(['devices'])?.status).toBe('error');
  expect(screen.queryByText(OUTDATED)).toBeNull();
});
