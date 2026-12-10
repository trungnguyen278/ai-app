// SPDX-License-Identifier: MIT
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/** A moment a screen marks by a value that changes as it comes, such as the subject it shows. */
export type Moment = string | number | boolean | undefined;

/**
 * Whether `read` has ended since `moment` took its present value: since a page began to show a
 * home, or a person of one, or since set-up added a device. Such a read tells of the moment only
 * if it was also sent since: a screen drops a read under way as it marks the moment, and reads
 * again (`useReadSinceOpened`, and set-up's "Added"; its "Ready" does so at its deadline, the
 * mark taken from the cache). A screen says what is there now, that a subject is gone, or a
 * device late, only from such a read: a list that the cache held from before, a read that waits
 * while the phone is offline, and one that keeps failing say nothing of now. Where such a read
 * lacks the subject, the page that it made the screen show instead, that the person left the
 * home or the person is gone, stays when a later read fails.
 *
 * A read that succeeds, or a change written to the cache, changes TanStack Query's
 * `dataUpdatedAt`, which a failed read, or one paused, leaves (@tanstack/query-core 5.105.3,
 * `successState`); `isFetchedAfterMount` counts failed reads too. A change is written to the
 * cache only as the cloud answered it, of what it changed: a home joined or left, a person
 * changed, and a device's only into a list that holds the device, since a list from before lacks
 * one just added. Any change counts, not only a later time, so that a phone's clock set back
 * between the two reads still tells. The state follows `moment` as the screen renders, as React
 * adjusts state that follows a prop (react.dev, You Might Not Need an Effect, "Adjusting some
 * state when a prop changes"), and renders again at once with it, before anything of the render
 * that marked it shows.
 */
export function useReadSince(read: { dataUpdatedAt: number }, moment: Moment): boolean {
  const [marked, mark] = useState({ moment, at: read.dataUpdatedAt });
  if (marked.moment !== moment) mark({ moment, at: read.dataUpdatedAt });
  return read.dataUpdatedAt !== marked.at;
}

/**
 * Whether a read has ended since a page of one item began to show `subject`, which a list that
 * `lacks` it needs before the page may say that the item is gone. A list that the cache held from
 * before cannot tell an item added since, by set-up or on another phone, from one gone, and a
 * read that waits while the phone is offline, or that is under way, tells nothing yet: the page
 * shows its shape until a read since tells. Until one has, while the list lacks the subject, such
 * a read is asked for: TanStack Query reads again as a page opens only a list older than its
 * `staleTime` (@tanstack/query-core 5.105.3, `refetchOnMount`). A read that the query `key`
 * had under way as the page began to show the subject was sent before, by another page, as the
 * cloud was then: it is dropped, and the ask sends a read of its own (`cancelRefetch`). TanStack
 * Query drops a read under way only in a query with data (`Query.fetch`): over no list at all, a
 * page joins the first read under way, as every page that opens over none does. The mark is the
 * query's own state: the page's result already says `fetching` for the read that the page itself
 * is about to send as it opens (`QueryObserver.createResult`, `_optimisticResults`).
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
  const since = useReadSince(read, subject);
  const under = queries.getQueryState(key)?.fetchStatus === 'fetching';
  const [began, begin] = useState({ subject, under });
  if (began.subject !== subject) begin({ subject, under });
  const asks = lacks && !since;
  const drops = began.under;
  const { refetch } = read;
  useEffect(() => {
    if (asks) void refetch({ cancelRefetch: drops });
  }, [asks, drops, refetch]);
  return since;
}
