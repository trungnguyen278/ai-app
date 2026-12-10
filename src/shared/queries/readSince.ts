// SPDX-License-Identifier: MIT
import { useEffect, useState } from 'react';

/** A moment a screen marks by a value that changes as it comes, such as the subject it shows. */
export type Moment = string | number | boolean | undefined;

/**
 * Whether `read` has ended since `moment` took its present value: since a page began to show a
 * home, or a person of one, or since set-up added a device, or since a deadline passed. A screen
 * says what is there now, that a subject is gone, or a device late, only from such a read: a list
 * that the cache held from before, a read that waits while the phone is offline, and one that
 * keeps failing say nothing of now. Where such a read lacks the subject, the page that it made
 * the screen show instead, that the person left the home or the person is gone, stays when a
 * later read fails.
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
 * `staleTime` (@tanstack/query-core 5.105.3, `refetchOnMount`). A read already under way is
 * joined, not dropped (`cancelRefetch: false`): it ends after the page opened.
 */
export function useReadSinceOpened(
  read: {
    dataUpdatedAt: number;
    refetch: (options: { cancelRefetch: boolean }) => Promise<unknown>;
  },
  subject: Moment,
  lacks: boolean,
): boolean {
  const since = useReadSince(read, subject);
  const asks = lacks && !since;
  const { refetch } = read;
  useEffect(() => {
    if (asks) void refetch({ cancelRefetch: false });
  }, [asks, refetch]);
  return since;
}
