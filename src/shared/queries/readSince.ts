// SPDX-License-Identifier: MIT
import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/** A moment a screen marks by a value that changes as it comes, such as the subject it shows. */
export type Moment = string | number | boolean | undefined;

/**
 * Reads `queryKey` again from now on, for a screen that says what is there now only from a read
 * sent since a moment: since set-up added a device, since "Ready"'s deadline passed, since a page
 * began to show its item over a read under way. A read under way was sent before, as the cloud
 * was then: it is dropped, then `mark` is given the last read that the cache holds, then the query
 * is read again. A read that ends after the mark, however soon, was sent since. A mark taken
 * before the drop, as the screen renders, would count a read sent before that ends between the
 * render and the effect that drops it: React generally runs the effects of a render that no
 * interaction caused once the screen is painted (react.dev, useEffect, "Caveats"), and Expo
 * Router opens a page from an effect of its own (expo-router 58.0.28, `RoutingQueueDrainer`).
 *
 * `cancelQueries` drops a read whether or not the query holds data, where `invalidateQueries`
 * drops it only in a query with data, and joins it otherwise (@tanstack/query-core 5.105.3,
 * `Query.fetch`'s `cancelRefetch`). The key is matched exactly, since `HOMES` begins every home's
 * keys. A query that no screen shows is only marked stale, not read again.
 */
export async function readAnew(
  queries: QueryClient,
  queryKey: QueryKey,
  mark: (read: number) => void,
): Promise<void> {
  await queries.cancelQueries({ queryKey, exact: true });
  mark(queries.getQueryState(queryKey)?.dataUpdatedAt ?? 0);
  await queries.invalidateQueries({ queryKey, exact: true });
}

/**
 * Whether a read has ended since a page of one item began to show `subject`, which a list that
 * `lacks` it needs before the page may say that the item is gone. A list that the cache held from
 * before cannot tell an item added since, by set-up or on another phone, from one gone, and a
 * read that waits while the phone is offline, or that is under way, tells nothing yet: the page
 * shows its shape until a read since tells. Where such a read lacks the subject, the page that it
 * made the screen show instead, that the person left the home or the item is gone, stays when a
 * later read fails.
 *
 * The page marks the moment as it renders when the query `key` has no read under way. A read
 * under way was sent before, by another page, as the cloud was then: the page marks nothing until
 * it has dropped that read, and reads again (`readAnew`), over a list or none, since a first read
 * may also end without an item added after it was sent. The query's own state tells, not the
 * page's result, which already says `fetching` for the read that the page itself is about to send
 * as it opens. While the list lacks the subject and no read since has ended, a read is asked for:
 * TanStack Query reads again as a page opens only a list older than its `staleTime`
 * (@tanstack/query-core 5.105.3, `refetchOnMount`). A read under way since the mark is joined;
 * before the mark none is asked for, since a read asked for then would not join the read being
 * dropped but send another (`Query.fetch` joins no read whose retryer was rejected). Where a
 * list is cached, reading again drops that one too and sends a third; where none is, reading
 * again joins it (`cancelRefetch` cancels only the read of a query with data).
 *
 * A read since is told by a change of `dataUpdatedAt`, which a read that succeeds, or a change
 * written to the cache, changes, and which a failed read, or one paused, leaves (`successState`;
 * `isFetchedAfterMount` counts failed reads too). A change is written to the cache only as the
 * cloud answered it, of what it changed: a home joined or left, a person changed, and a device's
 * only into a list that holds the device, since a list from before lacks one just added. Any
 * change counts, not only a later time, so that a phone's clock set back between two reads still
 * tells. The mark follows `subject` as the page renders, as React adjusts state that follows a
 * prop (react.dev, You Might Not Need an Effect, "Adjusting some state when a prop changes").
 */
export function useReadSinceOpened(
  read: {
    dataUpdatedAt: number;
    refetch: (options: { cancelRefetch: boolean }) => Promise<unknown>;
  },
  subject: Moment,
  lacks: boolean,
  key: QueryKey,
): boolean {
  const queries = useQueryClient();
  const opening = (): Opened => ({
    subject,
    key,
    at: queries.getQueryState(key)?.fetchStatus === 'fetching' ? undefined : read.dataUpdatedAt,
  });
  const [opened, open] = useState(opening);
  if (opened.subject !== subject) open(opening());
  const since = opened.at !== undefined && read.dataUpdatedAt !== opened.at;
  const asks = lacks && opened.at !== undefined && !since;
  const { refetch } = read;
  useEffect(() => {
    if (opened.at !== undefined) return;
    void readAnew(queries, opened.key, (at) =>
      open((now) => (now === opened ? { ...opened, at } : now)),
    );
  }, [opened, queries]);
  useEffect(() => {
    if (asks) void refetch({ cancelRefetch: false });
  }, [asks, refetch]);
  return since;
}

/** A subject as a page began to show it: its query, and the read it counts from, once marked. */
interface Opened {
  subject: Moment;
  key: QueryKey;
  at: number | undefined;
}
