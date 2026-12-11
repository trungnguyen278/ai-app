// SPDX-License-Identifier: MIT
import { notifyManager, useQueryClient, type QueryFilters } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import { Button, Notice, SPACE, Text } from '@/src/shared/design';

import { usePhoneNotice } from './offline';

/** A screen whose reads failed in the background: why, whether one is under way, and reading again. */
type Outdatedness = { error: Error; busy: boolean; refresh: () => void };

/**
 * Whether a screen that shows `reads` may be out of date: whether a read of one of them, which
 * the screen shows, failed after it had shown what an earlier read gave. One read for the whole
 * screen, as TanStack Query's `useIsFetching` is one for many queries, and as its maintainer
 * reports failed background reads once, from the cache, only for a query with data
 * (TkDodo, "React Query Error Handling").
 */
function useOutdated(reads: readonly QueryFilters[]): Outdatedness | undefined {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  // As `useIsFetching` follows the cache (@tanstack/react-query 5.105.3).
  const subscribe = useCallback(
    (change: () => void) => cache.subscribe(notifyManager.batchCalls(change)),
    [cache],
  );
  // Only the reads a screen shows, which are those it observes: a query left in the cache by a
  // screen gone would keep the notice, which nothing on the screen reads again.
  const shown = reads.map((filters): QueryFilters => ({ ...filters, type: 'active' }));
  const failed = () =>
    shown
      .flatMap((filters) => cache.findAll(filters))
      .find((query) => query.state.status === 'error' && query.state.data !== undefined)?.state
      .error ?? undefined;
  const fetching = () => shown.some((filters) => client.isFetching(filters) > 0);
  const error = useSyncExternalStore(subscribe, failed, failed);
  const busy = useSyncExternalStore(subscribe, fetching, fetching);
  if (error === undefined) return undefined;
  return {
    error,
    busy,
    refresh: () => void Promise.all(shown.map((filters) => client.refetchQueries(filters))),
  };
}

/**
 * What a screen says above what it last read when a read in the background fails: that it may
 * be out of date, why, and a way to read it all again at once. The screen keeps its content,
 * with "a little background error indicator", as TanStack Query's maintainer advises (TkDodo,
 * "Status Checks in React Query"): one for the whole screen, whichever of its `reads` failed,
 * that goes with the next read of each that succeeds. Nothing while none failed, nor while the
 * strip shows (ADR-0009, decisions 2 and 7): offline, it says it all, and Refresh could not read;
 * back online, the reads go again meanwhile.
 */
export function Outdated({ reads }: { reads: readonly QueryFilters[] }) {
  const text = useText();
  const outdated = useOutdated(reads);
  const strip = usePhoneNotice();
  if (outdated === undefined || strip !== 'none') return null;
  return (
    <View style={styles.section}>
      <View style={styles.fact}>
        <Notice role="status" ink="danger">
          {text('queries.outdated')}
        </Notice>
        <Text variant="caption" ink="textMuted">
          {text(failureMessage(outdated.error))}
        </Text>
      </View>
      <Button
        variant="secondary"
        label={text('queries.refresh')}
        busy={outdated.busy}
        onPress={outdated.refresh}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  fact: { gap: SPACE.xs },
});
